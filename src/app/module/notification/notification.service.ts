import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import sendMailer from '../../helpers/sendMailer';
import config from '../../config';
import { User, UserDocument } from '../user/entities/user.entity';
import { Notification, NotificationDocument } from './notification.entity';

export interface NotificationInput {
  type: string;
  title: string;
  body?: string;
  link?: string;
  data?: Record<string, string | number | boolean>;
}

export interface NotifyOptions {
  /** Also send an email (best effort). Use for actions the user must take. */
  email?: boolean;
}

/** Emitted after notifications are stored; the realtime gateway (P1.4) pushes it. */
export const NOTIFICATION_CREATED = 'notification.created';

const escapeHtml = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ]!,
  );

@Injectable()
export class NotificationService {
  private readonly logger = new Logger(NotificationService.name);

  constructor(
    @InjectModel(Notification.name)
    private readonly notifications: Model<NotificationDocument>,
    @InjectModel(User.name) private readonly users: Model<UserDocument>,
    private readonly emitter: EventEmitter2,
  ) {}

  /** Stores one notification per recipient; optionally emails them. */
  async notify(
    userIds: Array<string | Types.ObjectId | undefined | null>,
    input: NotificationInput,
    options: NotifyOptions = {},
  ) {
    const recipients = [
      ...new Set(
        userIds
          .filter((id): id is string | Types.ObjectId => Boolean(id))
          .map(String)
          .filter((id) => Types.ObjectId.isValid(id)),
      ),
    ];
    if (!recipients.length) return [];
    const docs = await this.notifications.insertMany(
      recipients.map((userId) => ({ ...input, userId })),
    );
    for (const doc of docs)
      this.emitter.emit(NOTIFICATION_CREATED, doc.toObject());
    if (options.email) await this.email(recipients, input);
    return docs;
  }

  /** Notifies every active admin (approval queues, scheduling work). */
  async notifyAdmins(input: NotificationInput, options: NotifyOptions = {}) {
    const admins = await this.users
      .find({ role: 'admin', status: 'active' })
      .select('_id')
      .lean();
    return this.notify(
      admins.map((a) => a._id),
      input,
      options,
    );
  }

  private async email(userIds: string[], input: NotificationInput) {
    if (!config.email.host) return; // SMTP not configured (dev/tests)
    const users = await this.users
      .find({ _id: { $in: userIds }, status: 'active' })
      .select('email firstName')
      .lean();
    await Promise.all(
      users.map((user) =>
        sendMailer(
          user.email,
          input.title,
          `<div style="font-family: Arial;">
            <p>Hi ${escapeHtml(user.firstName ?? '')},</p>
            <h3>${escapeHtml(input.title)}</h3>
            ${input.body ? `<p>${escapeHtml(input.body)}</p>` : ''}
            <p style="color:#6b7280;font-size:12px;">Sign in to your dashboard to view details.</p>
          </div>`,
        ).catch((error: unknown) =>
          this.logger.error(`Email to ${user.email} failed: ${String(error)}`),
        ),
      ),
    );
  }

  async list(
    userId: string,
    options: { page?: number; limit?: number; unreadOnly?: boolean } = {},
  ) {
    const page = Math.max(1, Math.floor(options.page ?? 1));
    const limit = Math.min(50, Math.max(1, Math.floor(options.limit ?? 20)));
    const filter = {
      userId,
      ...(options.unreadOnly ? { readAt: { $exists: false } } : {}),
    };
    const [data, total, unread] = await Promise.all([
      this.notifications
        .find(filter)
        .sort({ _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      this.notifications.countDocuments(filter),
      this.unreadCount(userId),
    ]);
    return { data, meta: { page, limit, total, unread } };
  }

  unreadCount(userId: string) {
    return this.notifications.countDocuments({
      userId,
      readAt: { $exists: false },
    });
  }

  async markRead(userId: string, id: string) {
    if (!Types.ObjectId.isValid(id))
      throw new BadRequestException('Invalid notification id');
    // Scoped by userId: users can only touch their own notifications.
    const result = await this.notifications.updateOne(
      { _id: id, userId, readAt: { $exists: false } },
      { $set: { readAt: new Date() } },
    );
    return { markedRead: result.modifiedCount };
  }

  async markAllRead(userId: string) {
    const result = await this.notifications.updateMany(
      { userId, readAt: { $exists: false } },
      { $set: { readAt: new Date() } },
    );
    return { markedRead: result.modifiedCount };
  }
}
