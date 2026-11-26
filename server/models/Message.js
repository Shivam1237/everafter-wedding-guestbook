import mongoose from 'mongoose';

export const RELATIONSHIPS = ['Family', 'Friends', 'Relatives', 'Not disclosed'];

const messageSchema = new mongoose.Schema({
  eventId: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', required: true, index: true },
  name: { type: String, required: true, trim: true, maxlength: 100 },
  relationship: { type: String, enum: ['', ...RELATIONSHIPS], default: '' },
  message: { type: String, required: true, trim: true, maxlength: 2000 },
  photoUrl: { type: String, default: '' },
  photoPublicId: { type: String, default: '' },
  idempotencyKey: { type: String, default: undefined, maxlength: 100 },
  createdAt: { type: Date, default: Date.now },
}, { versionKey: false });

messageSchema.index({ eventId: 1, createdAt: -1 });
messageSchema.index(
  { eventId: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } },
);

export default mongoose.models.Message || mongoose.model('Message', messageSchema);
