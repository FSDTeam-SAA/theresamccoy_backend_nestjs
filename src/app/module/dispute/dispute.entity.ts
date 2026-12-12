import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

export type DisputeDocument = HydratedDocument<Dispute>;
export const DISPUTE_STATUSES = ['open', 'under_review', 'resolved'] as const;
export type DisputeStatus = (typeof DISPUTE_STATUSES)[number];

/** A complaint about an engagement, handled by an admin (proposal: moderation and dispute resolution). */
@Schema({ timestamps: true })
export class Dispute {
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
  raisedBy!: Types.ObjectId;

  @Prop({ required: true, trim: true, maxlength: 2000 })
  reason!: string;

  @Prop({ type: String, enum: DISPUTE_STATUSES, default: 'open', index: true })
  status!: DisputeStatus;

  @Prop({
    type: [
      {
        authorId: {
          type: MongooseSchema.Types.ObjectId,
          ref: 'User',
          required: true,
        },
        role: { type: String, required: true },
        text: { type: String, required: true, maxlength: 5000 },
        at: { type: Date, default: Date.now },
      },
    ],
    default: [],
  })
  thread!: { authorId: Types.ObjectId; role: string; text: string; at: Date }[];

  @Prop({
    type: {
      note: { type: String, maxlength: 2000 },
      refunded: { type: Boolean, default: false },
      resolvedBy: { type: MongooseSchema.Types.ObjectId, ref: 'User' },
      resolvedAt: { type: Date },
    },
    _id: false,
  })
  resolution?: {
    note?: string;
    refunded: boolean;
    resolvedBy?: Types.ObjectId;
    resolvedAt?: Date;
  };

  createdAt?: Date;
  updatedAt?: Date;
}
export const DisputeSchema = SchemaFactory.createForClass(Dispute);
// One open case per engagement and person keeps the queue clean.
DisputeSchema.index(
  { engagementId: 1, raisedBy: 1 },
  {
    unique: true,
    partialFilterExpression: { status: { $in: ['open', 'under_review'] } },
  },
);
