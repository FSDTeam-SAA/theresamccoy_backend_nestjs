import { Schema as MongooseSchema } from 'mongoose';
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
export type EngagementDocument = HydratedDocument<Engagement>;
@Schema({ timestamps: true })
export class Engagement {
  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'Request',
    required: true,
    unique: true,
  })
  requestId!: Types.ObjectId;
  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'MeetingSchedule',
    required: true,
    unique: true,
  })
  meetingId!: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true })
  businessId!: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true })
  bookkeeperId!: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true })
  createdBy!: Types.ObjectId;

  @Prop()
  projectTitle!: string;

  @Prop({ required: true })
  projectDetails!: string;

  @Prop()
  contractText!: string;

  @Prop()
  projectValueCents!: number;

  @Prop()
  platformFeeCents!: number;

  @Prop({ default: 'usd', enum: ['usd'] })
  currency!: string;

  @Prop({
    default: 'contacted',
    enum: [
      'contacted',
      'bookkeeper_signed',
      'awaiting_payment',
      'active',
      'completed',
      'cancelled',
    ],
  })
  status!: string;

  @Prop({ default: 'unpaid', enum: ['unpaid', 'paid'] })
  paymentStatus!: string;

  @Prop({ default: false })
  contactUnlocked!: boolean;

  @Prop({ required: true })
  businessAgreed!: boolean;

  @Prop({ required: true })
  bookkeeperAgreed!: boolean;

  @Prop()
  bookkeeperSignature?: string;

  @Prop()
  businessSignature?: string;

  @Prop({ type: Date })
  bookkeeperSignedAt?: Date;

  @Prop({ type: Date })
  businessSignedAt?: Date;

  @Prop({ type: Date })
  paidAt?: Date;

  @Prop({ unique: true, sparse: true })
  stripePaymentIntentId?: string;

  @Prop({ type: Date })
  completedAt?: Date;

  @Prop({ type: Date })
  deadline?: Date;

  @Prop({
    type: [
      {
        title: { type: String, required: true },
        status: { type: String, default: 'Pending' },
      },
    ],
    default: [],
  })
  scopeSummary!: Array<{ title: string; status: string }>;

  @Prop({
    type: [
      {
        name: { type: String, required: true },
        url: { type: String, required: true },
      },
    ],
    default: [],
  })
  projectFiles!: Array<{ name: string; url: string }>;

  @Prop({
    type: [
      {
        title: { type: String, required: true },
        date: { type: String },
        completed: { type: Boolean, default: false },
      },
    ],
    default: [],
  })
  timeline!: Array<{ title: string; date?: string; completed?: boolean }>;

  @Prop({ type: Types.ObjectId, ref: 'User' })
  declinedBy?: Types.ObjectId;

  @Prop({ type: Date })
  declinedAt?: Date;

  @Prop({ trim: true, maxlength: 1000 })
  declineReason?: string;
}
export const EngagementSchema = SchemaFactory.createForClass(Engagement);
@Schema({ timestamps: true })
export class EngagementMessage {
  @Prop({ type: Date }) readAt?: Date;
  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'Engagement',
    required: true,
    index: true,
  })
  engagementId!: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true })
  senderId!: Types.ObjectId;

  @Prop({ required: true, maxlength: 5000 })
  text!: string;
}
export const EngagementMessageSchema =
  SchemaFactory.createForClass(EngagementMessage);
EngagementMessageSchema.index({ engagementId: 1, _id: -1 });

@Schema({ timestamps: true })
export class SupportMessage {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  userId!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  senderId!: Types.ObjectId;

  @Prop({ required: true, maxlength: 5000 })
  text!: string;
}

export const SupportMessageSchema =
  SchemaFactory.createForClass(SupportMessage);
