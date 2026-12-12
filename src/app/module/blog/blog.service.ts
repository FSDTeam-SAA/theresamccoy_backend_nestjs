import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { BLOG_TYPES, BlogPost, BlogPostDocument } from './blog.entity';

export const slugify = (text: string) =>
  text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);

const https = (url?: string) => !url || /^https:\/\//i.test(url);
const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export interface PostInput {
  title?: string;
  slug?: string;
  type?: string;
  excerpt?: string;
  body?: string;
  coverUrl?: string;
  resourceUrl?: string;
  category?: string;
  tags?: string[];
  seoTitle?: string;
  seoDescription?: string;
  published?: boolean;
}

@Injectable()
export class BlogService {
  constructor(
    @InjectModel(BlogPost.name) private readonly posts: Model<BlogPostDocument>,
  ) {}

  private validate(input: PostInput, creating: boolean) {
    if (creating && !input.title?.trim())
      throw new BadRequestException('A title is required');
    if (input.type && !(BLOG_TYPES as readonly string[]).includes(input.type))
      throw new BadRequestException('Invalid type');
    if (!https(input.coverUrl) || !https(input.resourceUrl))
      throw new BadRequestException(
        'Cover and resource links must start with https://',
      );
    if (
      input.tags &&
      (!Array.isArray(input.tags) ||
        input.tags.some((t) => typeof t !== 'string' || t.length > 40))
    )
      throw new BadRequestException('Tags must be short text values');
  }

  async create(authorId: string, input: PostInput) {
    this.validate(input, true);
    const slug = slugify(input.slug?.trim() || input.title!);
    if (!slug)
      throw new BadRequestException('Could not build a link from that title');
    try {
      return await this.posts.create({
        ...this.pick(input),
        slug,
        authorId,
        publishedAt: input.published ? new Date() : undefined,
      });
    } catch (e) {
      if ((e as { code?: number }).code === 11000)
        throw new ConflictException('Another post already uses this link');
      throw e;
    }
  }

  async update(id: string, input: PostInput) {
    if (!Types.ObjectId.isValid(id))
      throw new BadRequestException('Invalid id');
    this.validate(input, false);
    const current = await this.posts.findById(id);
    if (!current) throw new NotFoundException('Post not found');
    const set: Record<string, unknown> = this.pick(input);
    if (input.slug !== undefined) {
      const slug = slugify(input.slug);
      if (!slug) throw new BadRequestException('Invalid link');
      set.slug = slug;
    }
    // First publication stamps the date; unpublishing keeps it.
    if (input.published === true && !current.publishedAt)
      set.publishedAt = new Date();
    try {
      return await this.posts.findByIdAndUpdate(
        id,
        { $set: set },
        { new: true, runValidators: true },
      );
    } catch (e) {
      if ((e as { code?: number }).code === 11000)
        throw new ConflictException('Another post already uses this link');
      throw e;
    }
  }

  private pick(input: PostInput) {
    const keys = [
      'title',
      'type',
      'excerpt',
      'body',
      'coverUrl',
      'resourceUrl',
      'category',
      'tags',
      'seoTitle',
      'seoDescription',
      'published',
    ] as const;
    return Object.fromEntries(
      keys.filter((k) => input[k] !== undefined).map((k) => [k, input[k]]),
    );
  }

  async remove(id: string) {
    if (!Types.ObjectId.isValid(id))
      throw new BadRequestException('Invalid id');
    const post = await this.posts.findByIdAndDelete(id);
    if (!post) throw new NotFoundException('Post not found');
    return post;
  }

  async adminGet(id: string) {
    if (!Types.ObjectId.isValid(id))
      throw new BadRequestException('Invalid id');
    const post = await this.posts.findById(id);
    if (!post) throw new NotFoundException('Post not found');
    return post;
  }

  async list(opts: {
    admin: boolean;
    type?: string;
    category?: string;
    q?: string;
    page?: number;
    limit?: number;
  }) {
    const where: Record<string, unknown> = opts.admin
      ? {}
      : { published: true };
    if (opts.type) where.type = opts.type;
    if (opts.category) where.category = opts.category;
    if (opts.q?.trim())
      where.title = { $regex: escapeRegex(opts.q.trim()), $options: 'i' };
    const page = Math.max(1, opts.page ?? 1);
    const limit = Math.min(50, Math.max(1, opts.limit ?? 12));
    const [data, total] = await Promise.all([
      this.posts
        .find(where)
        .select(opts.admin ? '' : '-body')
        .sort({ publishedAt: -1, createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit),
      this.posts.countDocuments(where),
    ]);
    return { data, meta: { page, limit, total } };
  }

  async publicBySlug(slug: string) {
    const post = await this.posts.findOne({
      slug: slug.toLowerCase(),
      published: true,
    });
    if (!post) throw new NotFoundException('Post not found');
    return post;
  }
}
