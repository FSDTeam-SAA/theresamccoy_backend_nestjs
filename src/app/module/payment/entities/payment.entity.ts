import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import mongoose, { HydratedDocument, Types } from 'mongoose';

export type PaymentDocument = HydratedDocument<Payment>;

@Schema({ timestamps: true })
export class Payment {
  @Prop({ type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true })
  user!: Types.ObjectId;

  @Prop({ type: mongoose.Schema.Types.ObjectId, ref: 'Subscribe' })
  subscribe!: Types.ObjectId;

  /** Set for course purchases (paymentType "course"). */
  @Prop({ type: mongoose.Schema.Types.ObjectId, ref: 'Course' })
  course?: Types.ObjectId;

  @Prop()
  amount!: number;

  @Prop({ default: 'subscription' })
  paymentType!: string;

  @Prop({
    type: String,
    enum: ['pending', 'completed', 'failed', 'refunded'],
    default: 'pending',
  })
  status!: string;

  @Prop()
  stripePaymentIntentId!: string;

  /** When a subscription purchase lapses; unset for one-off plans and other payment types. */
  @Prop({ type: Date, index: true })
  expiresAt?: Date;
}

export const PaymentSchema = SchemaFactory.createForClass(Payment);
// Webhook lookups by intent id; "my payments" lists.
PaymentSchema.index({ stripePaymentIntentId: 1 }, { sparse: true });
PaymentSchema.index({ user: 1, createdAt: -1 });
