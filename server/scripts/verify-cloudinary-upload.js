import dotenv from 'dotenv';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import { PNG } from 'pngjs';
import { connectDatabase } from '../lib/database.js';
import { deleteGuestPhoto, getCloudinaryConfiguration } from '../lib/storage.js';
import Event from '../models/Event.js';
import Message from '../models/Message.js';

dotenv.config({ path: fileURLToPath(new URL('../../.env', import.meta.url)) });

const port = Number.parseInt(process.env.PORT || '4000', 10);
const baseUrl = `http://127.0.0.1:${port}/api/public/events`;
const eventSlug = `cloudinary-smoke-${randomUUID()}`;
let event;
let exitCode = 0;

async function postGuestMessage(slug, name, message, photo, idempotencyKey) {
  const form = new FormData();
  form.set('name', name);
  form.set('relationship', 'Friends');
  form.set('message', message);
  if (photo) form.set('photo', new Blob([photo], { type: 'image/png' }), 'guestbook-smoke.png');
  return fetch(`${baseUrl}/${encodeURIComponent(slug)}/messages`, {
    method: 'POST',
    headers: { 'Idempotency-Key': idempotencyKey },
    body: form,
    signal: AbortSignal.timeout(60_000),
  });
}

try {
  const config = getCloudinaryConfiguration();
  if (!config.configured) throw new Error(config.error);
  await connectDatabase();

  event = await Event.create({
    title: 'Temporary upload verification',
    coupleNames: 'Guestbook Photo Check',
    description: 'Temporary verification event; it will be removed automatically.',
    slug: eventSlug,
  });

  const eventResponse = await fetch(`${baseUrl}/${encodeURIComponent(eventSlug)}`);
  const eventPayload = await eventResponse.json();
  if (!eventResponse.ok) throw new Error(`Guestbook status endpoint returned HTTP ${eventResponse.status}.`);
  if (eventPayload.photoUpload?.configured !== true) {
    throw new Error(eventPayload.photoUpload?.error || 'The running backend reports photo uploads are not configured.');
  }

  const image = PNG.sync.write({ width: 1, height: 1, data: Buffer.from([166, 113, 82, 255]) });
  const photoResponse = await postGuestMessage(eventSlug, 'Upload Verification', 'Temporary photo upload verification.', image, randomUUID());
  const photoPayload = await photoResponse.json();
  if (!photoResponse.ok) throw new Error(`Photo message submission returned HTTP ${photoResponse.status}: ${photoPayload.error || 'request failed'}`);

  const photoMessage = await Message.findById(photoPayload.messageId);
  if (!photoMessage) throw new Error('The uploaded photo message was not found in MongoDB.');
  if (photoMessage.eventId.toString() !== event._id.toString()) throw new Error('The uploaded photo message references the wrong event.');
  if (!photoMessage.photoUrl?.startsWith('https://res.cloudinary.com/') || !photoMessage.photoPublicId) {
    throw new Error('The message was saved without its Cloudinary image URL and public ID.');
  }
  console.log('photo_upload=passed; cloudinary_url_saved=true; event_linked=true');

  const textResponse = await postGuestMessage(eventSlug, 'No Photo Verification', 'Temporary no-photo verification.', null, randomUUID());
  const textPayload = await textResponse.json();
  if (!textResponse.ok) throw new Error(`No-photo message submission returned HTTP ${textResponse.status}: ${textPayload.error || 'request failed'}`);
  const textMessage = await Message.findById(textPayload.messageId);
  if (!textMessage) throw new Error('The no-photo message was not found in MongoDB.');
  if (textMessage.eventId.toString() !== event._id.toString() || textMessage.photoUrl || textMessage.photoPublicId) {
    throw new Error('The no-photo message was not saved with the expected event and empty photo fields.');
  }
  console.log('no_photo_submission=passed; event_linked=true; photo_fields_empty=true');
} catch (error) {
  console.error(`verification_failed=${error.message}`);
  exitCode = 1;
} finally {
  let cleanupSucceeded = true;
  if (event) {
    try {
      const photos = await Message.find({ eventId: event._id, photoPublicId: { $ne: '' } }).select('photoPublicId').lean();
      for (const photo of photos) await deleteGuestPhoto(photo.photoPublicId);
      await Message.deleteMany({ eventId: event._id });
      await Event.deleteOne({ _id: event._id });
    } catch {
      cleanupSucceeded = false;
    }
  }
  await mongoose.disconnect();
  console.log(`temporary_data_cleanup=${cleanupSucceeded ? 'passed' : 'failed'}`);
  if (!cleanupSucceeded) exitCode = 1;
}

process.exitCode = exitCode;
