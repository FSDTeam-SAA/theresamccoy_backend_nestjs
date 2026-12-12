import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

export type BlogPostDocument = HydratedDocument<BlogPost>;
export const BLOG_TYPES = ['article', 'resource'] as const;

/** Blog article or downloadable resource for the public website. `body` is Markdown text. */
@Schema({ timestamps: true })
export class BlogPost {
  @Prop({ required: true, trim: true, maxlength: 200 }) title!: string;
  @Prop({ required: true, unique: true, lowercase: true, trim: true })
  slug!: string;
  @Prop({ type: String, enum: BLOG_TYPES, default: 'article', index: true })
  type!: 'article' | 'resource';
  @Prop({ trim: true, maxlength: 400 }) excerpt?: string;
  @Prop({ default: '', maxlength: 100_000 }) body!: string;
  @Prop() coverUrl?: string;
  /** For `resource` posts: the downloadable file or external link. */
  @Prop() resourceUrl?: string;
  @Prop({ trim: true, maxlength: 80, index: true }) category?: string;
  @Prop({ type: [String], default: [] }) tags!: string[];
  @Prop({ trim: true, maxlength: 70 }) seoTitle?: string;
  @Prop({ trim: true, maxlength: 160 }) seoDescription?: string;
  @Prop({ default: false, index: true }) published!: boolean;
  @Prop({ type: Date }) publishedAt?: Date;
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User' })
  authorId?: Types.ObjectId;
  createdAt?: Date;
  updatedAt?: Date;
}
export const BlogPostSchema = SchemaFactory.createForClass(BlogPost);
BlogPostSchema.index({ published: 1, publishedAt: -1 });
