import { randomBytes, randomUUID } from 'node:crypto';
import path from 'node:path';
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import MongoStore from 'connect-mongo';
import { rateLimit } from 'express-rate-limit';
import session from 'express-session';
import multer from 'multer';
import mongoose from 'mongoose';
import { z } from 'zod';
import Admin from '../models/Admin.js';
import Event from '../models/Event.js';
import Message from '../models/Message.js';
import { requireAdmin, requireCsrf, csrfTokenFor } from '../middleware/auth.js';
import { escapeRegex, eventSchema, loginSchema, messageSchema, safeCsvCell } from '../lib/validation.js';
import { getPublicUrl, makeQrPng, makeQrSvg } from '../lib/qr.js';
import { createSlug } from '../lib/slug.js';
import { deleteGuestPhoto, getCloudinaryConfiguration, uploadGuestPhoto, validateImageBuffer } from '../lib/storage.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 4, fieldSize: 3000 },
});
const dummyPasswordHash = await bcrypt.hash(randomBytes(32).toString('hex'), 12);

function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

function parse(schema, data, res) {
  const result = schema.safeParse(data);
  if (!result.success) {
    res.status(400).json({ error: 'Please check the highlighted fields.', fields: result.error.flatten().fieldErrors });
    return null;
  }
  return result.data;
}

function ensureObjectId(id, res) {
  if (!mongoose.isValidObjectId(id)) {
    res.status(404).json({ error: 'The requested item was not found.' });
    return false;
  }
  return true;
}

function serializeEvent(event, messageCount) {
  return {
    id: String(event._id),
    title: event.title,
    coupleNames: event.coupleNames,
    description: event.description,
    eventDate: event.eventDate || null,
    slug: event.slug,
    isActive: event.isActive,
    createdAt: event.createdAt,
    updatedAt: event.updatedAt,
    publicUrl: getPublicUrl(event.slug),
    messageCount,
  };
}

function safeFileNamePart(value) {
  return value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 42) || 'guestbook';
}

function buildMessageQuery(eventId, search, relationship) {
  const query = { eventId };
  if (search) {
    const matcher = new RegExp(escapeRegex(search.slice(0, 100)), 'i');
    query.$or = [{ name: matcher }, { message: matcher }];
  }
  if (relationship) query.relationship = relationship;
  return query;
}

function csvAttachment(res, filename, rows) {
  const contents = rows.map((row) => row.map(safeCsvCell).join(',')).join('\r\n');
  res.set({
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${filename}"`,
    'Cache-Control': 'private, no-store',
  }).send(`\uFEFF${contents}`);
}

function authRouter() {
  const router = Router();
  router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 8,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Too many sign-in attempts. Please wait 15 minutes and try again.' },
  });

  router.get('/session', asyncRoute(async (req, res) => {
    const csrfToken = csrfTokenFor(req.session);
    const admin = req.session.adminId
      ? await Admin.findById(req.session.adminId).select('_id email').lean()
      : null;
    if (!admin && req.session.adminId) delete req.session.adminId;
    res.json({ authenticated: Boolean(admin), admin: admin ? { email: admin.email } : null, csrfToken });
  }));

  router.post('/login', loginLimiter, requireCsrf, asyncRoute(async (req, res) => {
    const credentials = parse(loginSchema, req.body, res);
    if (!credentials) return;
    const admin = await Admin.findOne({ email: credentials.email.toLowerCase() }).select('+passwordHash');
    const passwordValid = await bcrypt.compare(credentials.password, admin?.passwordHash || dummyPasswordHash);
    if (!admin || !passwordValid) return res.status(401).json({ error: 'Email or password is incorrect.' });
    await new Promise((resolve, reject) => req.session.regenerate((error) => error ? reject(error) : resolve()));
    req.session.adminId = String(admin._id);
    const csrfToken = csrfTokenFor(req.session);
    await new Promise((resolve, reject) => req.session.save((error) => error ? reject(error) : resolve()));
    res.json({ authenticated: true, admin: { email: admin.email }, csrfToken });
  }));

  router.post('/logout', requireAdmin, requireCsrf, asyncRoute(async (req, res) => {
    await new Promise((resolve, reject) => req.session.destroy((error) => error ? reject(error) : resolve()));
    res.clearCookie('everafter.sid', { httpOnly: true, sameSite: 'strict', secure: process.env.NODE_ENV === 'production', path: '/' });
    res.status(204).end();
  }));
  return router;
}

function adminRouter() {
  const router = Router();
  router.use((_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });
  router.use(requireAdmin);

  router.get('/dashboard', asyncRoute(async (_req, res) => {
    const [totalEvents, activeEvents, totalMessages, recentMessages] = await Promise.all([
      Event.countDocuments(),
      Event.countDocuments({ isActive: true }),
      Message.countDocuments(),
      Message.find().sort({ createdAt: -1 }).limit(6).populate('eventId', 'title coupleNames slug').lean(),
    ]);
    res.json({
      totalEvents,
      activeEvents,
      totalMessages,
      recentMessages: recentMessages.map((message) => ({
        id: String(message._id), name: message.name, message: message.message,
        createdAt: message.createdAt,
        event: message.eventId ? { id: String(message.eventId._id), title: message.eventId.title, coupleNames: message.eventId.coupleNames, slug: message.eventId.slug } : null,
      })),
    });
  }));

  router.get('/events', asyncRoute(async (req, res) => {
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const pageSize = Math.min(50, Math.max(1, Number.parseInt(req.query.pageSize, 10) || 20));
    const search = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 100) : '';
    const filter = search ? { $or: [
      { title: new RegExp(escapeRegex(search), 'i') },
      { coupleNames: new RegExp(escapeRegex(search), 'i') },
    ] } : {};
    const [events, total] = await Promise.all([
      Event.find(filter).sort({ createdAt: -1 }).skip((page - 1) * pageSize).limit(pageSize).lean(),
      Event.countDocuments(filter),
    ]);
    const ids = events.map((event) => event._id);
    const counts = await Message.aggregate([{ $match: { eventId: { $in: ids } } }, { $group: { _id: '$eventId', count: { $sum: 1 } } }]);
    const countMap = new Map(counts.map((item) => [String(item._id), item.count]));
    res.json({ events: events.map((event) => serializeEvent(event, countMap.get(String(event._id)) || 0)), page, pageSize, total, pages: Math.ceil(total / pageSize) });
  }));

  router.post('/events', requireCsrf, asyncRoute(async (req, res) => {
    const fields = parse(eventSchema, req.body, res);
    if (!fields) return;
    let event;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        event = await Event.create({ ...fields, slug: createSlug(fields.coupleNames) });
        break;
      } catch (error) {
        if (error.code !== 11000 || attempt === 2) throw error;
      }
    }
    res.status(201).json({ event: serializeEvent(event, 0) });
  }));

  router.get('/events/:id', asyncRoute(async (req, res) => {
    if (!ensureObjectId(req.params.id, res)) return;
    const event = await Event.findById(req.params.id).lean();
    if (!event) return res.status(404).json({ error: 'Event not found.' });
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const pageSize = 10;
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const relationship = typeof req.query.relationship === 'string' ? req.query.relationship : '';
    const allowedRelationships = ['', 'Family', 'Friends', 'Relatives', 'Not disclosed'];
    if (!allowedRelationships.includes(relationship)) return res.status(400).json({ error: 'Unknown relationship filter.' });
    const filter = buildMessageQuery(event._id, search, relationship);
    const [messages, total] = await Promise.all([
      Message.find(filter).sort({ createdAt: -1 }).skip((page - 1) * pageSize).limit(pageSize).lean(),
      Message.countDocuments(filter),
    ]);
    res.json({
      event: serializeEvent(event, await Message.countDocuments({ eventId: event._id })),
      messages: messages.map((message) => ({
        id: String(message._id), name: message.name, relationship: message.relationship,
        message: message.message, photoUrl: message.photoUrl || '', createdAt: message.createdAt,
      })),
      page, pageSize, total, pages: Math.ceil(total / pageSize),
    });
  }));

  router.put('/events/:id', requireCsrf, asyncRoute(async (req, res) => {
    if (!ensureObjectId(req.params.id, res)) return;
    const fields = parse(eventSchema, req.body, res);
    if (!fields) return;
    const event = await Event.findByIdAndUpdate(req.params.id, { ...fields, updatedAt: new Date() }, { new: true, runValidators: true });
    if (!event) return res.status(404).json({ error: 'Event not found.' });
    res.json({ event: serializeEvent(event, await Message.countDocuments({ eventId: event._id })) });
  }));

  router.patch('/events/:id/status', requireCsrf, asyncRoute(async (req, res) => {
    if (!ensureObjectId(req.params.id, res)) return;
    const parsed = parse(z.object({ isActive: z.boolean() }), req.body, res);
    if (!parsed) return;
    const event = await Event.findByIdAndUpdate(req.params.id, { isActive: parsed.isActive, updatedAt: new Date() }, { new: true });
    if (!event) return res.status(404).json({ error: 'Event not found.' });
    res.json({ event: serializeEvent(event, await Message.countDocuments({ eventId: event._id })) });
  }));

  router.delete('/events/:id', requireCsrf, asyncRoute(async (req, res) => {
    if (!ensureObjectId(req.params.id, res)) return;
    const event = await Event.findById(req.params.id);
    if (!event) return res.status(404).json({ error: 'Event not found.' });
    const photos = await Message.find({ eventId: event._id, photoPublicId: { $ne: '' } }).select('photoPublicId').lean();
    for (const photo of photos) {
      try { await deleteGuestPhoto(photo.photoPublicId); }
      catch { console.error('A guest photo could not be removed from Cloudinary during event deletion.'); }
    }
    await Message.deleteMany({ eventId: event._id });
    await event.deleteOne();
    res.status(204).end();
  }));

  router.get('/events/:id/qr', asyncRoute(async (req, res) => {
    if (!ensureObjectId(req.params.id, res)) return;
    const event = await Event.findById(req.params.id).select('slug coupleNames title').lean();
    if (!event) return res.status(404).json({ error: 'Event not found.' });
    const url = getPublicUrl(event.slug);
    const format = req.query.format === 'svg' ? 'svg' : 'png';
    const filename = `${safeFileNamePart(event.coupleNames)}-${safeFileNamePart(event.title)}-${event.slug.slice(-10)}-qr.${format}`;
    res.set({
      'Content-Type': format === 'svg' ? 'image/svg+xml; charset=utf-8' : 'image/png',
      'Content-Disposition': `${req.query.download === '1' ? 'attachment' : 'inline'}; filename="${path.basename(filename)}"`,
      'Cache-Control': 'private, no-store',
    });
    if (format === 'svg') res.send(await makeQrSvg(url));
    else res.send(await makeQrPng(url));
  }));

  router.get('/events/:id/export.csv', asyncRoute(async (req, res) => {
    if (!ensureObjectId(req.params.id, res)) return;
    const event = await Event.findById(req.params.id).select('slug').lean();
    if (!event) return res.status(404).json({ error: 'Event not found.' });
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const relationship = typeof req.query.relationship === 'string' ? req.query.relationship : '';
    const allowedRelationships = ['', 'Family', 'Friends', 'Relatives', 'Not disclosed'];
    if (!allowedRelationships.includes(relationship)) return res.status(400).json({ error: 'Unknown relationship filter.' });
    const messages = await Message.find(buildMessageQuery(event._id, search, relationship)).sort({ createdAt: -1 }).lean();
    const rows = [['Guest name', 'Relationship', 'Wishes', 'Photo URL', 'Submitted at']];
    for (const message of messages) rows.push([message.name, message.relationship, message.message, message.photoUrl, message.createdAt.toISOString()]);
    csvAttachment(res, `${event.slug}-guestbook-messages.csv`, rows);
  }));

  router.delete('/events/:id/messages/:messageId', requireCsrf, asyncRoute(async (req, res) => {
    if (!ensureObjectId(req.params.id, res) || !ensureObjectId(req.params.messageId, res)) return;
    const message = await Message.findOne({ _id: req.params.messageId, eventId: req.params.id });
    if (!message) return res.status(404).json({ error: 'Message not found for this event.' });
    if (message.photoPublicId) {
      try { await deleteGuestPhoto(message.photoPublicId); }
      catch { console.error('A guest photo could not be removed from Cloudinary during message deletion.'); }
    }
    await message.deleteOne();
    res.status(204).end();
  }));
  return router;
}

function publicRouter() {
  const router = Router();
  const messageLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: 20,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Too many submissions from this connection. Please try again later.' },
  });

  router.get('/events/:slug', asyncRoute(async (req, res) => {
    const event = await Event.findOne({ slug: req.params.slug }).select('title coupleNames description eventDate slug isActive').lean();
    if (!event) return res.status(404).json({ error: 'This guestbook could not be found.' });
    const photoUpload = getCloudinaryConfiguration();
    res.json({
      event: { title: event.title, coupleNames: event.coupleNames, description: event.description, eventDate: event.eventDate || null, slug: event.slug, isActive: event.isActive },
      photoUpload: { configured: photoUpload.configured, error: photoUpload.error },
    });
  }));

  router.post('/events/:slug/messages', messageLimiter, upload.single('photo'), asyncRoute(async (req, res) => {
    const event = await Event.findOne({ slug: req.params.slug }).select('_id isActive').lean();
    if (!event) return res.status(404).json({ error: 'This guestbook could not be found.' });
    if (!event.isActive) return res.status(410).json({ error: 'This guestbook is currently closed.' });
    const fields = parse(messageSchema, req.body, res);
    if (!fields) return;
    const idempotencyKey = (req.get('idempotency-key') || randomUUID()).slice(0, 100);
    const existing = await Message.findOne({ eventId: event._id, idempotencyKey }).select('_id').lean();
    if (existing) return res.status(200).json({ success: true, messageId: String(existing._id) });

    let photo;
    if (req.file) {
      const detected = await validateImageBuffer(req.file.buffer);
      photo = await uploadGuestPhoto(req.file.buffer, detected.mime);
    }
    const currentEvent = await Event.findById(event._id).select('isActive').lean();
    if (!currentEvent || !currentEvent.isActive) {
      if (photo?.publicId) {
        try { await deleteGuestPhoto(photo.publicId); }
        catch { console.error('A guest photo could not be removed after the event closed.'); }
      }
      return res.status(currentEvent ? 410 : 404).json({ error: currentEvent ? 'This guestbook is currently closed.' : 'This guestbook could not be found.' });
    }
    try {
      const message = await Message.create({ ...fields, eventId: event._id, idempotencyKey, photoUrl: photo?.url || '', photoPublicId: photo?.publicId || '' });
      res.status(201).json({ success: true, messageId: String(message._id) });
    } catch (error) {
      if (photo?.publicId) {
        try { await deleteGuestPhoto(photo.publicId); }
        catch { console.error('A guest photo could not be removed after a failed message save.'); }
      }
      if (error.code === 11000) {
        const duplicate = await Message.findOne({ eventId: event._id, idempotencyKey }).select('_id').lean();
        if (duplicate) return res.status(200).json({ success: true, messageId: String(duplicate._id) });
      }
      throw error;
    }
  }));
  return router;
}

export function createApiRouter() {
  const router = Router();
  router.get('/health', (_req, res) => res.json({ status: 'ok', database: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected' }));
  router.use('/auth', authRouter());
  router.use('/public', publicRouter());
  router.use('/admin', adminRouter());
  return router;
}

export function createSessionMiddleware() {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) throw new Error('SESSION_SECRET must contain at least 32 characters.');
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required to start the server.');
  if (mongoose.connection.readyState !== 1) throw new Error('Connect to MongoDB before creating the application session store.');
  return session({
    name: 'everafter.sid',
    secret,
    resave: false,
    saveUninitialized: false,
    store: MongoStore.create({ clientPromise: Promise.resolve(mongoose.connection.getClient()), collectionName: 'sessions', ttl: 8 * 60 * 60 }),
    cookie: { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict', maxAge: 8 * 60 * 60 * 1000, path: '/' },
  });
}
