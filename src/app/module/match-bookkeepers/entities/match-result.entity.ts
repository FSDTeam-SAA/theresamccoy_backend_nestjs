import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type MatchResultDocument = HydratedDocument<MatchResult>;

@Schema({ _id: false })
export class MatchRanking {
  @Prop({ type: Types.ObjectId, ref: 'Bookkeeper', required: true })
  bookkeeperId!: Types.ObjectId;

  @Prop({ required: true, min: 0, max: 100 })
  score!: number;

  @Prop({ type: [String], default: [] })
  reasons!: string[];

  @Prop({ type: [String], default: [] })
  skillGaps!: string[];
}

const MatchRankingSchema = SchemaFactory.createForClass(MatchRanking);

/**
 * Cached AI rerank for one business (ADR-0003). `key` changes whenever the
 * business edits its profile or the pre-filtered candidate set changes, so a
 * stale ranking is never served; old entries expire after a day.
 */
@Schema({ timestamps: true })
export class MatchResult {
  @Prop({ type: Types.ObjectId, ref: 'Businesswoner', required: true })
  businessId!: Types.ObjectId;

  @Prop({ required: true })
  key!: string;

  @Prop({ type: [MatchRankingSchema], default: [] })
  rankings!: MatchRanking[];

  @Prop({ type: Date, required: true })
  expiresAt!: Date;
}

export const MatchResultSchema = SchemaFactory.createForClass(MatchResult);
MatchResultSchema.index({ businessId: 1, key: 1 }, { unique: true });
MatchResultSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
