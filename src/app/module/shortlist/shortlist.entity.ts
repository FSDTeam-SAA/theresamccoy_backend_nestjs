import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

export type ShortlistDocument = HydratedDocument<ShortlistEntry>;

/** A bookkeeper a business owner saved for later comparison. `bookkeeperId` is the profile id. */
@Schema({ timestamps: true })
export class ShortlistEntry {
  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'User',
    required: true,
    index: true,
  })
  businessUserId!: Types.ObjectId;

  @Prop({
    type: MongooseSchema.Types.ObjectId,
    ref: 'Bookkeeper',
    required: true,
  })
  bookkeeperId!: Types.ObjectId;

  createdAt?: Date;
}
export const ShortlistSchema = SchemaFactory.createForClass(ShortlistEntry);
ShortlistSchema.index({ businessUserId: 1, bookkeeperId: 1 }, { unique: true });
