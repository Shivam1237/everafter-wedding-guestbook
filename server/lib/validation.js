import { z } from 'zod';
import { RELATIONSHIPS } from '../models/Message.js';

const trimmedText = (max) => z.string().trim().min(1).max(max);

export const loginSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(200),
});

export const eventSchema = z.object({
  title: trimmedText(120),
  coupleNames: trimmedText(120),
  description: trimmedText(300),
  eventDate: z.union([z.string().datetime().or(z.string().date()), z.literal('')]).optional().transform((value) => value || undefined),
  isActive: z.boolean().optional().default(true),
});

export const messageSchema = z.object({
  name: trimmedText(100),
  relationship: z.enum(RELATIONSHIPS).optional().or(z.literal('')),
  message: trimmedText(2000),
});

export function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function safeCsvCell(value) {
  const text = String(value ?? '').replace(/[\r\n]+/g, ' ');
  const guarded = /^[=+\-@\t]/.test(text) ? `'${text}` : text;
  return `"${guarded.replaceAll('"', '""')}"`;
}
