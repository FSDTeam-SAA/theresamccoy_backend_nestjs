import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createHash, randomBytes } from 'crypto';
import { Model } from 'mongoose';
import config from '../../config';
import sendMailer from '../../helpers/sendMailer';
import { toCsv } from '../analytics/csv';
import {
  SUBSCRIBER_STATUSES,
  Subscriber,
  SubscriberDocument,
} from './newsletter.entity';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const TOKEN_TTL_MS = 3 * 24 * 60 * 60 * 1000;
const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');
const token = () => randomBytes(32).toString('hex');
const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

@Injectable()
export class NewsletterService {
  private readonly logger = new Logger(NewsletterService.name);

  constructor(
    @InjectModel(Subscriber.name)
    private readonly subscribers: Model<SubscriberDocument>,
  ) {}

  /**
   * Always succeeds from the caller's point of view, so the form can't be used to
   * discover who is already subscribed.
   */
  async subscribe(rawEmail: string) {
    const email = (rawEmail ?? '').trim().toLowerCase();
    if (!EMAIL.test(email) || email.length > 254)
      throw new BadRequestException('Enter a valid email address');
    const existing = await this.subscribers.findOne({ email });
    if (existing?.status === 'confirmed') return { ok: true };

    const confirm = token();
    const fields = {
      status: 'pending' as const,
      confirmTokenHash: sha256(confirm),
      confirmTokenExpiresAt: new Date(Date.now() + TOKEN_TTL_MS),
    };
    if (existing)
      await this.subscribers.updateOne({ _id: existing._id }, { $set: fields });
    else
      await this.subscribers.create({
        email,
        unsubscribeToken: token(),
        ...fields,
      });

    const link = `${config.websiteUrl}/newsletter/confirm?token=${confirm}`;
    try {
      await sendMailer(
        email,
        'Confirm your subscription',
        `<p>Thanks for your interest in The Bookkeepers Marketplace.</p><p><a href="${link}">Confirm your subscription</a></p><p>If you didn’t ask for this, ignore this email and you won’t be subscribed.</p>`,
      );
    } catch (error) {
      // Mail not configured (dev) or temporarily down: the signup is stored, so don't fail the visitor.
      this.logger.warn(
        `Confirmation email to a new subscriber failed: ${String(error)}`,
      );
    }
    return { ok: true };
  }

  async confirm(confirmToken: string) {
    const sub = await this.subscribers.findOne({
      confirmTokenHash: sha256(confirmToken ?? ''),
      status: 'pending',
    });
    if (
      !sub ||
      !sub.confirmTokenExpiresAt ||
      sub.confirmTokenExpiresAt < new Date()
    )
      throw new BadRequestException(
        'This confirmation link is invalid or has expired',
      );
    sub.status = 'confirmed';
    sub.confirmedAt = new Date();
    sub.confirmTokenHash = undefined;
    sub.confirmTokenExpiresAt = undefined;
    await sub.save();
    return { confirmed: true };
  }

  async unsubscribe(unsubscribeToken: string) {
    const sub = await this.subscribers.findOneAndUpdate(
      { unsubscribeToken: unsubscribeToken ?? '' },
      { $set: { status: 'unsubscribed', unsubscribedAt: new Date() } },
    );
    if (!sub) throw new NotFoundException('Unsubscribe link not recognised');
    return { unsubscribed: true };
  }

  async list(opts: {
    status?: string;
    q?: string;
    page?: number;
    limit?: number;
  }) {
    if (
      opts.status &&
      !(SUBSCRIBER_STATUSES as readonly string[]).includes(opts.status)
    )
      throw new BadRequestException('Invalid status');
    const where: Record<string, unknown> = {};
    if (opts.status) where.status = opts.status;
    if (opts.q?.trim())
      where.email = { $regex: escapeRegex(opts.q.trim()), $options: 'i' };
    const page = Math.max(1, opts.page ?? 1);
    const limit = Math.min(100, Math.max(1, opts.limit ?? 20));
    const [data, total] = await Promise.all([
      this.subscribers
        .find(where)
        .select('email status confirmedAt createdAt')
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit),
      this.subscribers.countDocuments(where),
    ]);
    return { data, meta: { page, limit, total } };
  }

  async exportCsv(status = 'confirmed') {
    if (!(SUBSCRIBER_STATUSES as readonly string[]).includes(status))
      throw new BadRequestException('Invalid status');
    const rows = await this.subscribers
      .find({ status } as Record<string, unknown>)
      .select('email status confirmedAt createdAt')
      .sort({ createdAt: 1 })
      .lean();
    return toCsv(
      rows.map((r) => ({
        email: r.email,
        status: r.status,
        subscribedAt: r.confirmedAt ?? r.createdAt ?? null,
      })),
      ['email', 'status', 'subscribedAt'],
    );
  }

  async remove(id: string) {
    const sub = await this.subscribers.findByIdAndDelete(id);
    if (!sub) throw new NotFoundException('Subscriber not found');
    return { deleted: true };
  }
}
