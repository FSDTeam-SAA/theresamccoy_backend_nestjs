import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema } from 'mongoose';

export type SettingDocument = HydratedDocument<Setting>;

/** One admin-editable platform value (see SETTING_DEFINITIONS for the allowed keys). */
@Schema({ timestamps: true })
export class Setting {
  @Prop({ required: true, unique: true }) key!: string;
  @Prop({ type: MongooseSchema.Types.Mixed, required: true }) value!: unknown;
}
export const SettingSchema = SchemaFactory.createForClass(Setting);
