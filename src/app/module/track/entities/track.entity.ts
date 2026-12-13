import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import mongoose, { HydratedDocument, Types } from 'mongoose';

export type TrackDocument = HydratedDocument<Track>;
export type TrackCompletionDocument = HydratedDocument<TrackCompletion>;

export const MAX_TRACK_COURSES = 20;

/** A specialization track: an ordered set of courses plus an optional capstone assessment. */
@Schema({ timestamps: true })
export class Track {
  @Prop({ required: true, trim: true, maxlength: 160 })
  name!: string;

  @Prop({ trim: true, maxlength: 2000 })
  description?: string;

  @Prop()
  photo?: string;

  /** Courses in learning order. */
  @Prop({
    type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Course' }],
    default: [],
  })
  courseIds!: Types.ObjectId[];

  /** Optional assessment form the learner must have approved to finish the track. */
  @Prop({ type: mongoose.Schema.Types.ObjectId, ref: 'ApplicationForm' })
  capstoneFormId?: Types.ObjectId;

  @Prop({ enum: ['draft', 'published'], default: 'draft', index: true })
  status!: string;
}

export const TrackSchema = SchemaFactory.createForClass(Track);

/** One learner finishing one track; carries the verifiable credential id. */
@Schema({ timestamps: true })
export class TrackCompletion {
  @Prop({ type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true })
  userId!: Types.ObjectId;

  @Prop({ type: mongoose.Schema.Types.ObjectId, ref: 'Track', required: true })
  trackId!: Types.ObjectId;

  @Prop({ required: true, unique: true })
  certificateID!: string;

  @Prop({ required: true })
  completedAt!: Date;
}

export const TrackCompletionSchema =
  SchemaFactory.createForClass(TrackCompletion);
TrackCompletionSchema.index({ userId: 1, trackId: 1 }, { unique: true });
