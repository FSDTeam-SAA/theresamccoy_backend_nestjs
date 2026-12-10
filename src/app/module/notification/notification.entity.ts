import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

export type NotificationDocument = HydratedDocument<Notification>;

/** In-app notification (proposal: "Notifications center" in both portals). */
@Schema({ timestamps: true })
export class Notification {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true })
  userId!: Types.ObjectId;

  /** Event-derived type, e.g. `request.created`; lets the UI pick an icon. */
  @Prop({ required: true, trim: true, maxlength: 80 })
  type!: string;

  @Prop({ required: true, trim: true, maxlength: 200 })
  title!: string;

  @Prop({ trim: true, maxlength: 1000 })
  body?: string;

  /** App-relative path the UI should open, e.g. `/dashboard/requests`. */
  @Prop({ trim: true, maxlength: 300 })
  link?: string;

  /** Small structured context (ids) for deep links; never contact details. */
  @Prop({ type: MongooseSchema.Types.Mixed })
  data?: Record<string, string | number | boolean>;

  @Prop({ type: Date })
  readAt?: Date;

  createdAt?: Date;
}

export const NotificationSchema = SchemaFactory.createForClass(Notification);
NotificationSchema.index({ userId: 1, _id: -1 });
NotificationSchema.index({ userId: 1, readAt: 1 });
// Keep the collection bounded: notifications expire after 180 days.
NotificationSchema.index(
  { createdAt: 1 },
  { expireAfterSeconds: 180 * 24 * 60 * 60 },
);
