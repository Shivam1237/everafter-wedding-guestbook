import mongoose from 'mongoose';

const eventSchema = new mongoose.Schema({
  title: { type: String, required: true, trim: true, maxlength: 120 },
  coupleNames: { type: String, required: true, trim: true, maxlength: 120 },
  description: { type: String, required: true, trim: true, maxlength: 300 },
  eventDate: { type: Date, default: null },
  slug: { type: String, required: true, unique: true, index: true },
  isActive: { type: Boolean, default: true, required: true },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
}, { versionKey: false });

eventSchema.index({ createdAt: -1 });
eventSchema.pre('save', function updateTimestamp() {
  this.updatedAt = new Date();
});

export default mongoose.models.Event || mongoose.model('Event', eventSchema);
