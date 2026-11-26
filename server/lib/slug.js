import { randomBytes } from 'node:crypto';

export function createSlug(source) {
  const base = source.normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 42) || 'wedding';
  return `${base}-${randomBytes(5).toString('hex')}`;
}
