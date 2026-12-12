import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type SubscriberDocument = HydratedDocument<Subscriber>;
export const SUBSCRIBER_STATUSES = [
  'pending',
  'confirmed',
  'unsubscribed',
] as const;

/** Newsletter subscriber with double opt-in: nothing is sent until the address is confirmed. */
@Schema({ timestamps: true })
export class Subscriber {
  @Prop({ required: true, unique: true, lowercase: true, trim: true })
  email!: string;
  @Prop({
    type: String,
    enum: SUBSCRIBER_STATUSES,
    default: 'pending',
    index: true,
  })
  status!: 'pending' | 'confirmed' | 'unsubscribed';
  /** SHA-256 of the emailed confirmation token (the token itself is never stored). */
  @Prop() confirmTokenHash?: string;
  @Prop({ type: Date }) confirmTokenExpiresAt?: Date;
  /** Random, lets any future email carry a one-click unsubscribe link. */
  @Prop({ required: true, unique: true }) unsubscribeToken!: string;
  @Prop({ type: Date }) confirmedAt?: Date;
  @Prop({ type: Date }) unsubscribedAt?: Date;
  createdAt?: Date;
}
export const SubscriberSchema = SchemaFactory.createForClass(Subscriber);
