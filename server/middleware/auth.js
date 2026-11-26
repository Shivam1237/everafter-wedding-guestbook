import { randomBytes, timingSafeEqual } from 'node:crypto';
import Admin from '../models/Admin.js';

export function csrfTokenFor(session) {
  if (!session.csrfToken) session.csrfToken = cryptoRandomToken();
  return session.csrfToken;
}

function cryptoRandomToken() {
  return randomBytes(32).toString('hex');
}

export function requireCsrf(req, res, next) {
  const provided = req.get('x-csrf-token') || '';
  const expected = req.session?.csrfToken || '';
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (!a.length || a.length !== b.length || !timingSafeEqual(a, b)) {
    return res.status(403).json({ error: 'Your session expired. Refresh the page and try again.' });
  }
  next();
}

export async function requireAdmin(req, res, next) {
  try {
    const adminId = req.session?.adminId;
    if (!adminId) return res.status(401).json({ error: 'Please sign in to continue.' });
    const admin = await Admin.findById(adminId).select('_id email').lean();
    if (!admin) {
      delete req.session.adminId;
      return res.status(401).json({ error: 'Please sign in to continue.' });
    }
    req.admin = admin;
    next();
  } catch (error) {
    next(error);
  }
}
