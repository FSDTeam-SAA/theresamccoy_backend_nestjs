import { Schema as MongooseSchema } from 'mongoose';
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
export type EngagementDocument = HydratedDocument<Engagement>;

export interface SignatureAudit {
  method: 'typed' | 'docusign';
  at: Date;
  ip?: string;
  userAgent?: string;
  /** DocuSign's own signing time, when it differs from `at`. */
  providerSignedAt?: Date;
}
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

  @Prop({ default: 'unpaid', enum: ['unpaid', 'paid', 'refunded'] })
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

  /** How the contract was signed; set when the first party signs. */
  @Prop({ type: String, enum: ['typed', 'docusign'] })
  signingMethod?: 'typed' | 'docusign';

  /** IP address, browser and time of each signature (audit trail). */
  @Prop({ type: Object })
  bookkeeperSignatureAudit?: SignatureAudit;

  @Prop({ type: Object })
  businessSignatureAudit?: SignatureAudit;

  /** DocuSign envelope for this contract; one per engagement. */
  @Prop({ type: String, unique: true, sparse: true })
  docusignEnvelopeId?: string;

  /** Vault documents holding the signed contract and DocuSign's certificate. */
  @Prop({ type: [String], default: [] })
  signedDocumentIds!: string[];

  @Prop({ type: Date })
  paidAt?: Date;

  /** Reminder keys already sent (e.g. `sign:contacted`, `payment`) — keeps cron jobs idempotent. */
  @Prop({ type: [String], default: [] })
  remindersSent!: string[];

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

  /** Project milestones: the business plans them, the bookkeeper updates progress. */
  @Prop({
    type: [
      {
        title: { type: String, required: true, maxlength: 160 },
        description: { type: String, maxlength: 1000 },
        dueDate: { type: Date },
        status: {
          type: String,
          enum: ['pending', 'in_progress', 'done'],
          default: 'pending',
        },
        completedAt: { type: Date },
      },
    ],
    default: [],
  })
  milestones!: Array<{
    _id: Types.ObjectId;
    title: string;
    description?: string;
    dueDate?: Date;
    status: 'pending' | 'in_progress' | 'done';
    completedAt?: Date;
  }>;

  @Prop({ type: Types.ObjectId, ref: 'User' })
  declinedBy?: Types.ObjectId;

  @Prop({ type: Date })
  declinedAt?: Date;

  @Prop({ trim: true, maxlength: 1000 })
  declineReason?: string;
}
export const EngagementSchema = SchemaFactory.createForClass(Engagement);
// Participant lists ($or on either side) and the reminder scheduler's status scans.
EngagementSchema.index({ businessId: 1, createdAt: -1 });
EngagementSchema.index({ bookkeeperId: 1, createdAt: -1 });
EngagementSchema.index({ status: 1, updatedAt: 1 });
EngagementSchema.index({ status: 1, businessSignedAt: 1 });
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

  @Prop({ default: '', maxlength: 5000 })
  text!: string;

  /** Vault documents of this engagement shared in the message (max 5). */
  @Prop({
    type: [MongooseSchema.Types.ObjectId],
    ref: 'VaultDocument',
    default: [],
  })
  attachments!: Types.ObjectId[];
}
export const EngagementMessageSchema =
  SchemaFactory.createForClass(EngagementMessage);
EngagementMessageSchema.index({ engagementId: 1, _id: -1 });

// Support messages live in module/support/support.entity.ts (single canonical schema).
