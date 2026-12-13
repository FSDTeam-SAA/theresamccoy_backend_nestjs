import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import mongoose, { HydratedDocument, Types } from 'mongoose';

export type SubscribeDocument = HydratedDocument<Subscribe>;

@Schema({ timestamps: true })
export class Subscribe {
  @Prop()
  planName!: string;

  @Prop()
  price!: number;

  @Prop()
  features!: [string];

  /** Days a purchase stays active; 0 = one-off, never lapses. */
  @Prop({ default: 0, min: 0, max: 3650 })
  durationDays!: number;

  @Prop({ type: [mongoose.Schema.Types.ObjectId], ref: 'User' })
  user!: Types.ObjectId[];
}

export const SubscribeSchema = SchemaFactory.createForClass(Subscribe);
SubscribeSchema.index({ user: 1 });
