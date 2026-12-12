import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { User } from '../user/entities/user.entity';
import { SupportMessage } from './support.entity';
import { JwtPayload } from '../../middlewares/auth.guard';
import { DomainEvents } from '../../events/domain-events';
@Injectable()
export class SupportService {
  constructor(
    @InjectModel(SupportMessage.name)
    private readonly messages: Model<SupportMessage>,
    @InjectModel(User.name) private readonly users: Model<User>,
    private readonly events: DomainEvents,
  ) {}
  private async target(userId: string) {
    if (!Types.ObjectId.isValid(userId))
      throw new BadRequestException('Invalid user ID');
    if (
      !(await this.users.exists({
        _id: userId,
        role: { $in: ['business', 'bookkeeper'] },
      }))
    )
      throw new NotFoundException('Support user not found');
  }
  async send(userId: string, actor: JwtPayload, text: string) {
    await this.target(userId);
    if (!text.trim()) throw new BadRequestException('Message is required');
    const message = await this.messages.create({
      userId,
      senderId: actor.id,
      text: text.trim(),
      fromAdmin: actor.role === 'admin',
    });
    this.events.emit('support.message_sent', {
      userId: String(userId),
      fromAdmin: message.fromAdmin,
    });
    return message;
  }
  async list(userId: string, before?: string) {
    await this.target(userId);
    if (before && !Types.ObjectId.isValid(before))
      throw new BadRequestException('Invalid cursor');
    return this.messages
      .find({
        userId,
        ...(before ? { _id: { $lt: new Types.ObjectId(before) } } : {}),
      })
      .sort({ _id: -1 })
      .limit(50);
  }
  async read(userId: string, actor: JwtPayload, through: string) {
    await this.target(userId);
    if (!Types.ObjectId.isValid(through))
      throw new BadRequestException('Invalid cursor');
    const result = await this.messages.updateMany(
      {
        userId,
        fromAdmin: actor.role !== 'admin',
        _id: { $lte: new Types.ObjectId(through) },
        readAt: { $exists: false },
      },
      { $set: { readAt: new Date() } },
    );
    return { markedRead: result.modifiedCount };
  }
  async inbox() {
    return this.messages.aggregate([
      { $sort: { _id: -1 } },
      {
        $group: {
          _id: '$userId',
          lastMessage: { $first: '$$ROOT' },
          unreadCount: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $eq: ['$fromAdmin', false] },
                    { $eq: [{ $ifNull: ['$readAt', null] }, null] },
                  ],
                },
                1,
                0,
              ],
            },
          },
        },
      },
      { $sort: { 'lastMessage._id': -1 } },
      { $limit: 100 },
      {
        $lookup: {
          from: 'users',
          localField: '_id',
          foreignField: '_id',
          pipeline: [
            { $project: { firstName: 1, lastName: 1, email: 1, role: 1 } },
          ],
          as: 'user',
        },
      },
      { $addFields: { user: { $first: '$user' } } },
    ]);
  }
  /** Latest 50 messages of one user's thread with sender populated (legacy engagement support API). */
  async thread(userId: string) {
    await this.target(userId);
    return this.messages
      .find({ userId })
      .populate('senderId', 'firstName lastName profilePicture role')
      .sort({ _id: -1 })
      .limit(50);
  }
  /** Latest 50 messages across all threads, for the admin overview. */
  async recentAll() {
    return this.messages
      .find()
      .populate('userId', 'firstName lastName profilePicture role')
      .populate('senderId', 'firstName lastName profilePicture role')
      .sort({ _id: -1 })
      .limit(50);
  }
  /** Most recent message of a user's thread, or across all threads when userId is omitted. */
  async latest(userId?: string) {
    return this.messages
      .findOne(userId ? { userId } : {})
      .sort({ _id: -1 })
      .lean();
  }
  async unread(userId: string) {
    return this.messages.countDocuments({
      userId,
      fromAdmin: true,
      readAt: { $exists: false },
    });
  }
}
