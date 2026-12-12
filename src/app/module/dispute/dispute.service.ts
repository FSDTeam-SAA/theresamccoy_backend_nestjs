import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { DomainEvents } from '../../events/domain-events';
import { JwtPayload } from '../../middlewares/auth.guard';
import {
  Engagement,
  EngagementDocument,
} from '../engagement/entities/engagement.entity';
import { EngagementService } from '../engagement/engagement.service';
import {
  DISPUTE_STATUSES,
  Dispute,
  DisputeDocument,
  DisputeStatus,
} from './dispute.entity';

const POPULATE_USER = 'firstName lastName email';

@Injectable()
export class DisputeService {
  constructor(
    @InjectModel(Dispute.name)
    private readonly disputes: Model<DisputeDocument>,
    @InjectModel(Engagement.name)
    private readonly engagements: Model<EngagementDocument>,
    private readonly engagementService: EngagementService,
    private readonly events: DomainEvents,
  ) {}

  private oid(id: string, label: string) {
    if (!Types.ObjectId.isValid(id))
      throw new BadRequestException(`Invalid ${label}`);
    return new Types.ObjectId(id);
  }

  private participants(e: { businessId: unknown; bookkeeperId: unknown }) {
    return [String(e.businessId), String(e.bookkeeperId)];
  }

  async open(actor: JwtPayload, engagementId: string, reason: string) {
    const engagement = await this.engagements.findById(
      this.oid(engagementId, 'engagement id'),
    );
    if (!engagement) throw new NotFoundException('Engagement not found');
    if (!this.participants(engagement).includes(actor.id))
      throw new ForbiddenException();
    if (!['active', 'completed'].includes(engagement.status))
      throw new ConflictException(
        'Disputes can be opened once a project has started',
      );
    if (!reason?.trim())
      throw new BadRequestException('Please describe the problem');
    try {
      const dispute = await this.disputes.create({
        engagementId: engagement._id,
        raisedBy: actor.id,
        reason: reason.trim().slice(0, 2000),
      });
      this.events.emit('dispute.opened', {
        disputeId: String(dispute._id),
        engagementId: String(engagement._id),
        projectTitle: engagement.projectTitle,
      });
      return dispute;
    } catch (error) {
      if ((error as { code?: number }).code === 11000)
        throw new ConflictException(
          'You already have an open dispute for this project',
        );
      throw error;
    }
  }

  mine(actor: JwtPayload) {
    return this.disputes
      .find({ raisedBy: actor.id })
      .populate('engagementId', 'projectTitle status')
      .sort({ createdAt: -1 })
      .limit(100);
  }

  async list(status?: string, page = 1, limit = 20) {
    if (status && !(DISPUTE_STATUSES as readonly string[]).includes(status))
      throw new BadRequestException('Invalid status');
    const where: Record<string, unknown> = status ? { status } : {};
    const safePage = Math.max(1, page);
    const safeLimit = Math.min(100, Math.max(1, limit));
    const [data, total] = await Promise.all([
      this.disputes
        .find(where)
        .populate('raisedBy', POPULATE_USER)
        .populate(
          'engagementId',
          'projectTitle status paymentStatus platformFeeCents',
        )
        .sort({ createdAt: -1 })
        .skip((safePage - 1) * safeLimit)
        .limit(safeLimit),
      this.disputes.countDocuments(where),
    ]);
    return { data, meta: { page: safePage, limit: safeLimit, total } };
  }

  /** Admin, or the person who raised it. */
  async get(actor: JwtPayload, id: string) {
    const dispute = await this.disputes
      .findById(this.oid(id, 'dispute id'))
      .populate('raisedBy', POPULATE_USER)
      .populate(
        'engagementId',
        'projectTitle status paymentStatus platformFeeCents businessId bookkeeperId',
      )
      .populate('thread.authorId', POPULATE_USER);
    if (!dispute) throw new NotFoundException('Dispute not found');
    if (
      actor.role !== 'admin' &&
      String((dispute.raisedBy as unknown as { _id: unknown })._id) !== actor.id
    )
      throw new ForbiddenException();
    return dispute;
  }

  async addMessage(actor: JwtPayload, id: string, text: string) {
    if (!text?.trim() || text.length > 5000)
      throw new BadRequestException('Message must contain 1–5000 characters');
    const dispute = await this.disputes.findById(this.oid(id, 'dispute id'));
    if (!dispute) throw new NotFoundException('Dispute not found');
    if (actor.role !== 'admin' && String(dispute.raisedBy) !== actor.id)
      throw new ForbiddenException();
    if (dispute.status === 'resolved')
      throw new ConflictException('This dispute is resolved');
    dispute.thread.push({
      authorId: new Types.ObjectId(actor.id),
      role: actor.role,
      text: text.trim(),
      at: new Date(),
    });
    if (actor.role === 'admin' && dispute.status === 'open')
      dispute.status = 'under_review';
    return dispute.save();
  }

  async setStatus(id: string, status: DisputeStatus) {
    if (!['open', 'under_review'].includes(status))
      throw new BadRequestException('Use resolve to close a dispute');
    const dispute = await this.disputes.findOneAndUpdate(
      { _id: this.oid(id, 'dispute id'), status: { $ne: 'resolved' } },
      { $set: { status } },
      { new: true },
    );
    if (!dispute)
      throw new ConflictException('Dispute not found or already resolved');
    return dispute;
  }

  /** Close the case; optionally refund the platform fee through Stripe first. */
  async resolve(
    actor: JwtPayload,
    id: string,
    note: string | undefined,
    refund: boolean,
  ) {
    const dispute = await this.disputes.findById(this.oid(id, 'dispute id'));
    if (!dispute) throw new NotFoundException('Dispute not found');
    if (dispute.status === 'resolved')
      throw new ConflictException('This dispute is already resolved');
    const engagement = await this.engagements.findById(dispute.engagementId);
    if (refund) {
      // Refund first: if Stripe fails the dispute stays open so it can be retried.
      await this.engagementService.refundFee(String(dispute.engagementId));
    }
    dispute.status = 'resolved';
    dispute.resolution = {
      note: note?.trim() || undefined,
      refunded: refund,
      resolvedBy: new Types.ObjectId(actor.id),
      resolvedAt: new Date(),
    };
    await dispute.save();
    this.events.emit('dispute.resolved', {
      disputeId: String(dispute._id),
      engagementId: String(dispute.engagementId),
      projectTitle: engagement?.projectTitle,
      refunded: refund,
      participantUserIds: engagement
        ? this.participants(engagement)
        : [String(dispute.raisedBy)],
    });
    return dispute;
  }
}
