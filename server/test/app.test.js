import 'dotenv/config';
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import bcrypt from 'bcryptjs';
import jsQR from 'jsqr';
import mongoose from 'mongoose';
import { PNG } from 'pngjs';
import request from 'supertest';
import { createApp } from '../app.js';
import Admin from '../models/Admin.js';
import Message from '../models/Message.js';
import { connectDatabase } from '../lib/database.js';

const testUri = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/wedding_guestbook_test';
assert.match(testUri, /\/wedding_guestbook_test(?:\?|$)/, 'Integration tests must use the dedicated wedding_guestbook_test database.');
process.env.MONGODB_URI = testUri;
process.env.SESSION_SECRET = 'test-session-secret-which-is-long-enough-000000';
process.env.APP_URL = 'http://localhost:5173';
process.env.NODE_ENV = 'test';
process.env.CLOUDINARY_CLOUD_NAME = '';
process.env.CLOUDINARY_API_KEY = '';
process.env.CLOUDINARY_API_SECRET = '';

let app;
let browser;

before(async () => {
  await connectDatabase(testUri);
  await mongoose.connection.dropDatabase();
  await Admin.create({ email: 'owner@example.test', passwordHash: await bcrypt.hash('correct-horse-battery-staple', 4) });
  app = createApp();
});

after(async () => {
  if (browser?.app?.listening) {
    browser.app.closeAllConnections?.();
    await new Promise((resolve) => browser.app.close(resolve));
  }
  await mongoose.connection.dropDatabase();
  if (app?.locals.sessionStore?.close) await app.locals.sessionStore.close();
  await mongoose.disconnect();
});

test('admin auth, event lifecycle, QR, guest submission, separation, filters, CSV, and deletion', async () => {
  browser = request.agent(app);
  const initial = await browser.get('/api/auth/session').expect(200);
  let csrf = initial.body.csrfToken;

  await browser.get('/api/admin/dashboard').expect(401);
  await browser.post('/api/auth/login').set('X-CSRF-Token', csrf)
    .send({ email: 'owner@example.test', password: 'wrong-password' }).expect(401);
  const login = await browser.post('/api/auth/login').set('X-CSRF-Token', csrf)
    .send({ email: 'owner@example.test', password: 'correct-horse-battery-staple' }).expect(200);
  csrf = login.body.csrfToken;
  assert.equal(login.body.authenticated, true);

  await browser.post('/api/admin/events').set('X-CSRF-Token', csrf)
    .send({ title: '', coupleNames: '', description: '' }).expect(400);
  const firstResponse = await browser.post('/api/admin/events').set('X-CSRF-Token', csrf)
    .send({ title: 'Wedding Celebration', coupleNames: 'Asha & Rohan', description: 'Leave us a little love.', eventDate: '2027-01-04' }).expect(201);
  const secondResponse = await browser.post('/api/admin/events').set('X-CSRF-Token', csrf)
    .send({ title: 'Reception', coupleNames: 'Mira & Dev', description: 'We are glad you are here.' }).expect(201);
  const first = firstResponse.body.event;
  const second = secondResponse.body.event;
  assert.notEqual(first.slug, second.slug);
  assert.equal(first.publicUrl, `http://localhost:5173/event/${first.slug}`);

  const qr = await browser.get(`/api/admin/events/${first.id}/qr?format=png`).expect(200);
  assert.equal(qr.headers['content-type'], 'image/png');
  assert.equal(qr.body.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  const qrPixels = PNG.sync.read(qr.body);
  const decodedQr = jsQR(new Uint8ClampedArray(qrPixels.data), qrPixels.width, qrPixels.height);
  assert.equal(decodedQr?.data, first.publicUrl);
  const svg = await browser.get(`/api/admin/events/${second.id}/qr?format=svg`).expect(200);
  assert.match(svg.headers['content-type'], /image\/svg\+xml/);
  assert.match(svg.body.toString('utf8'), /<svg/);

  const publicEvent = await browser.get(`/api/public/events/${first.slug}`).expect(200);
  assert.equal(publicEvent.body.photoUpload.configured, false);
  assert.match(publicEvent.body.photoUpload.error, /CLOUDINARY_CLOUD_NAME.*CLOUDINARY_API_KEY.*CLOUDINARY_API_SECRET/);
  const firstWish = await browser.post(`/api/public/events/${first.slug}/messages`).set('Idempotency-Key', 'guest-asha-1')
    .field('name', '  Nisha  ').field('relationship', 'Friends').field('message', 'Wishing you a lifetime of laughter!').expect(201);
  const duplicateWish = await browser.post(`/api/public/events/${first.slug}/messages`).set('Idempotency-Key', 'guest-asha-1')
    .field('name', 'Nisha').field('relationship', 'Friends').field('message', 'Wishing you a lifetime of laughter!').expect(200);
  assert.equal(duplicateWish.body.messageId, firstWish.body.messageId);
  const savedFirstWish = await Message.findById(firstWish.body.messageId);
  assert.equal(savedFirstWish.eventId.toString(), first.id);
  for (let index = 0; index < 10; index += 1) {
    await browser.post(`/api/public/events/${first.slug}/messages`).set('Idempotency-Key', `guest-extra-${index}`)
      .field('name', `Guest ${index + 1}`).field('relationship', 'Relatives').field('message', `A lovely wish ${index + 1}.`).expect(201);
  }
  const secondWish = await browser.post(`/api/public/events/${second.slug}/messages`).set('Idempotency-Key', 'guest-mira-1')
    .field('name', 'Kabir').field('relationship', 'Family').field('message', 'A beautiful day and a beautiful journey.').expect(201);
  const savedSecondWish = await Message.findById(secondWish.body.messageId);
  assert.equal(savedSecondWish.eventId.toString(), second.id);

  const details = await browser.get(`/api/admin/events/${first.id}`).expect(200);
  assert.equal(details.body.messages.length, 10);
  assert.equal(details.body.total, 11);
  assert.equal(details.body.event.messageCount, 11);
  const secondPage = await browser.get(`/api/admin/events/${first.id}?page=2`).expect(200);
  assert.equal(secondPage.body.messages.length, 1);
  assert.equal(secondPage.body.total, 11);
  const filtered = await browser.get(`/api/admin/events/${first.id}?search=laughter&relationship=Friends`).expect(200);
  assert.equal(filtered.body.total, 1);
  assert.equal(filtered.body.messages[0].name, 'Nisha');
  const csv = await browser.get(`/api/admin/events/${first.id}/export.csv`).expect(200);
  assert.match(csv.headers['content-type'], /text\/csv/);
  assert.match(csv.text, /Nisha/);
  assert.doesNotMatch(csv.text, /Kabir|beautiful journey/);

  const invalidImage = await browser.post(`/api/public/events/${first.slug}/messages`).set('Idempotency-Key', 'guest-invalid-image')
    .field('name', 'Sam').field('relationship', '').field('message', 'Hello!')
    .attach('photo', Buffer.from('not an image'), { filename: 'photo.png', contentType: 'image/png' }).expect(415);
  assert.match(invalidImage.body.error, /JPEG, PNG, or WebP/);

  const pngHeader = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
  const missingStorage = await browser.post(`/api/public/events/${first.slug}/messages`).set('Idempotency-Key', 'guest-photo-needs-storage')
    .field('name', 'Sam').field('relationship', '').field('message', 'Hello!')
    .attach('photo', pngHeader, { filename: 'photo.png', contentType: 'image/png' }).expect(503);
  assert.match(missingStorage.body.error, /CLOUDINARY_CLOUD_NAME/);

  const oversized = await browser.post(`/api/public/events/${first.slug}/messages`).set('Idempotency-Key', 'guest-oversized-photo')
    .field('name', 'Sam').field('relationship', '').field('message', 'Hello!')
    .attach('photo', Buffer.alloc(5 * 1024 * 1024 + 1), { filename: 'large.jpg', contentType: 'image/jpeg' }).expect(413);
  assert.match(oversized.body.error, /5 MB or smaller/);

  await browser.patch(`/api/admin/events/${first.id}/status`).set('X-CSRF-Token', csrf).send({ isActive: false }).expect(200);
  const closed = await browser.get(`/api/public/events/${first.slug}`).expect(200);
  assert.equal(closed.body.event.isActive, false);
  await browser.post(`/api/public/events/${first.slug}/messages`).field('name', 'Sam').field('message', 'Hello!').expect(410);

  const messageId = filtered.body.messages[0].id;
  await browser.delete(`/api/admin/events/${first.id}/messages/${messageId}`).set('X-CSRF-Token', csrf).expect(204);
  await browser.delete(`/api/admin/events/${first.id}`).set('X-CSRF-Token', csrf).expect(204);
  await browser.get(`/api/public/events/${first.slug}`).expect(404);
  const remaining = await browser.get('/api/admin/events').expect(200);
  assert.equal(remaining.body.total, 1);
  assert.equal(remaining.body.events[0].id, second.id);

  await browser.post('/api/auth/logout').set('X-CSRF-Token', csrf).expect(204);
  await browser.get('/api/admin/dashboard').expect(401);
  const anonymousSession = await browser.get('/api/auth/session').expect(200);
  const secondLogin = await browser.post('/api/auth/login').set('X-CSRF-Token', anonymousSession.body.csrfToken)
    .send({ email: 'owner@example.test', password: 'correct-horse-battery-staple' }).expect(200);
  await browser.post('/api/auth/logout').set('X-CSRF-Token', secondLogin.body.csrfToken).expect(204);
});
