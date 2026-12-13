import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import mongoose, { HydratedDocument, Types } from 'mongoose';

export type MentoringSessionDocument = HydratedDocument<MentoringSession>;

export const MENTORING_STATUSES = [
  'open',
  'booked',
  'completed',
  'cancelled',
] as const;
export type MentoringStatus = (typeof MENTORING_STATUSES)[number];

/** One mentoring slot. The admin publishes it; one bookkeeper books it. */
@Schema({ timestamps: true })
export class MentoringSession {
  @Prop({ required: true, trim: true, maxlength: 120 })
  mentorName!: string;

  @Prop({ required: true, type: Date })
  startsAt!: Date;

  @Prop({ default: 45, min: 15, max: 240 })
  durationMinutes!: number;

  @Prop({ trim: true, maxlength: 300 })
  topic?: string;

  /** https link entered by the admin (Zoom, Meet…); shown only to the booked learner. */
  @Prop({ trim: true })
  meetingLink?: string;

  @Prop({ type: String, enum: MENTORING_STATUSES, default: 'open' })
  status!: MentoringStatus;

  @Prop({ type: mongoose.Schema.Types.ObjectId, ref: 'User' })
  bookedBy?: Types.ObjectId;

  @Prop({ type: Date })
  bookedAt?: Date;

  /** Admin notes after the session, or the reason it was cancelled. */
  @Prop({ trim: true, maxlength: 2000 })
  notes?: string;

  @Prop({ type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true })
  createdBy!: Types.ObjectId;

  /** Reminder keys already sent, so each goes out once. */
  @Prop({ type: [String], default: [] })
  remindersSent!: string[];
}

export const MentoringSessionSchema =
  SchemaFactory.createForClass(MentoringSession);
MentoringSessionSchema.index({ status: 1, startsAt: 1 });
MentoringSessionSchema.index({ bookedBy: 1, startsAt: -1 });
