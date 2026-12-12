import { Schema as MongooseSchema } from 'mongoose';
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
export type ReviewDocument = HydratedDocument<Review>;

@Schema({ timestamps: true })
export class Review {
  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'Engagement',
    required: true,
    index: true,
  })
  engagementId!: Types.ObjectId;
  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'User',
    required: true,
    index: true,
  })
  reviewerId!: Types.ObjectId;
  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'User',
    required: true,
    index: true,
  })
  revieweeId!: Types.ObjectId;
  /** 30- and 90-day check-ins happen while the project runs; `final` after completion. */
  @Prop({
    type: String,
    enum: ['30_day', '90_day', 'final'],
    default: 'final',
    index: true,
  })
  cycle!: '30_day' | '90_day' | 'final';
  /** Overall score (1–5). */
  @Prop({ required: true, min: 1, max: 5 })
  rating!: number;
  /** Optional per-dimension scores (1–5) feeding the profile's rating breakdown. */
  @Prop({
    type: {
      communication: { type: Number, min: 1, max: 5 },
      accuracy: { type: Number, min: 1, max: 5 },
      timeliness: { type: Number, min: 1, max: 5 },
      expertise: { type: Number, min: 1, max: 5 },
    },
    _id: false,
  })
  ratings?: {
    communication?: number;
    accuracy?: number;
    timeliness?: number;
    expertise?: number;
  };
  @Prop({ required: true, trim: true, maxlength: 2000 })
  comment!: string;
}
export const ReviewSchema = SchemaFactory.createForClass(Review);
ReviewSchema.index(
  { engagementId: 1, reviewerId: 1, cycle: 1 },
  { unique: true },
);
