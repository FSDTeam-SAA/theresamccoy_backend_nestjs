import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import Stripe from 'stripe';
import config from '../../config';
import { JwtPayload } from '../../middlewares/auth.guard';
import { Bookkeeper } from '../bookkeeper/entities/bookkeeper.entity';
import { Businesswoner } from '../businesswoner/entities/businesswoner.entity';
import { MeetingSchedule } from '../meeting-schedule/entities/meeting-schedule.entity';
import { Request } from '../request/entities/request.entity';
import { User } from '../user/entities/user.entity';
import { CreateMilestoneDto, UpdateMilestoneDto } from './dto/milestone.dto';
import {
  CreateEngagementDto,
  SignEngagementDto,
} from './dto/create-engagement.dto';
import {
  Engagement,
  EngagementDocument,
  EngagementMessage,
} from './entities/engagement.entity';
import { SupportService } from '../support/support.service';
import { DomainEvents, EngagementFact, idOf } from '../../events/domain-events';
import { SettingsService } from '../settings/settings.service';
import { VaultDocument, VaultDocumentDoc } from '../document/document.entity';
import { isDocusignEnabled } from '../docusign/docusign.config';

export interface SignatureInfo {
  signerName: string;
  method: 'typed' | 'docusign';
  ip?: string;
  userAgent?: string;
  /** DocuSign's own signing time. */
  providerSignedAt?: Date;
}

export function calculateFee(projectValue: number, feePercent = 10) {
  if (
    !Number.isFinite(projectValue) ||
    projectValue < 5 ||
    projectValue > 9999999 ||
    Math.abs(projectValue * 100 - Math.round(projectValue * 100)) > 0.000001
  )
    throw new BadRequestException(
      'Project value must be USD 5–9,999,999 with at most two decimals',
    );
  const projectValueCents = Math.round(projectValue * 100);
  return {
    projectValueCents,
    platformFeeCents: Math.round((projectValueCents * feePercent) / 100),
  };
}
@Injectable()
export class EngagementService {
  private readonly stripe = config.stripe.secretKey
    ? new Stripe(config.stripe.secretKey)
    : undefined;
  constructor(
    @InjectModel(Engagement.name)
    private readonly engagements: Model<Engagement>,
    @InjectModel(MeetingSchedule.name)
    private readonly meetings: Model<MeetingSchedule>,
    @InjectModel(Request.name) private readonly requests: Model<Request>,
    @InjectModel(Businesswoner.name)
    private readonly businesses: Model<Businesswoner>,
    @InjectModel(Bookkeeper.name)
    private readonly bookkeepers: Model<Bookkeeper>,
    @InjectModel(User.name) private readonly users: Model<User>,
    @InjectModel(EngagementMessage.name)
    private readonly messages: Model<EngagementMessage>,
    @InjectModel(VaultDocument.name)
    private readonly vault: Model<VaultDocumentDoc>,
    private readonly support: SupportService,
    private readonly events: DomainEvents,
    private readonly settings: SettingsService,
  ) {}

  /** Common engagement payload for domain events (User ids, never contacts). */
  private fact(engagement: {
    _id: unknown;
    businessId: unknown;
    bookkeeperId: unknown;
    projectTitle?: string;
  }): EngagementFact {
    return {
      engagementId: idOf(engagement._id),
      businessUserId: idOf(engagement.businessId),
      bookkeeperUserId: idOf(engagement.bookkeeperId),
      projectTitle: engagement.projectTitle,
    };
  }

  async create(dto: CreateEngagementDto, actor: JwtPayload) {
    if (actor.role !== 'admin') throw new ForbiddenException();
    if (dto.businessAgreed !== true || dto.bookkeeperAgreed !== true)
      throw new BadRequestException('Both parties must agree to proceed');

    const fee = calculateFee(
      dto.projectValue,
      await this.settings.get('platformFeePercent'),
    );
    const meeting = await this.meetings.findById(dto.meetingId);
    if (!meeting || meeting.status !== 'completed' || !meeting.completedAt)
      throw new BadRequestException('A completed pre-meeting is required');
    const request = await this.requests.findById(meeting.requestId);
    if (
      !request ||
      request.status !== 'accepted' ||
      String(request.businessId) !== String(meeting.businessId) ||
      String(request.bookkeeperId) !== String(meeting.bookkeeperId)
    )
      throw new BadRequestException(
        'Meeting must belong to the accepted request',
      );
    const business = await this.businesses.findById(request.businessId);
    const bookkeeper = await this.bookkeepers.findById(request.bookkeeperId);
    if (!business || !bookkeeper)
      throw new NotFoundException('Participant profile missing');
    try {
      const created = await this.engagements.create({
        meetingId: meeting._id,
        requestId: request._id,
        businessId: business.userId,
        bookkeeperId: bookkeeper.userId,
        createdBy: actor.id,
        projectTitle: dto.projectTitle,
        projectDetails: dto.projectDetails,
        contractText: dto.contractText,
        ...(dto.deadline ? { deadline: dto.deadline } : {}),
        ...(dto.scopeSummary ? { scopeSummary: dto.scopeSummary } : {}),
        ...(dto.projectFiles ? { projectFiles: dto.projectFiles } : {}),
        ...(dto.timeline ? { timeline: dto.timeline } : {}),
        businessAgreed: true,
        bookkeeperAgreed: true,
        ...fee,
        status: 'contacted',
        paymentStatus: 'unpaid',
        contactUnlocked: false,
      });
      this.events.emit('engagement.created', this.fact(created));
      return created;
    } catch (error) {
      if ((error as { code?: number }).code === 11000)
        throw new ConflictException(
          'Engagement already exists for this request',
        );
      throw error;
    }
  }

  async findOne(id: string, actor: JwtPayload): Promise<EngagementDocument> {
    if (!Types.ObjectId.isValid(id))
      throw new BadRequestException('Invalid engagement ID');
    const engagement = await this.engagements
      .findById(id)
      .populate('businessId', 'firstName lastName profilePicture')
      .populate('bookkeeperId', 'firstName lastName profilePicture');
    if (!engagement) throw new NotFoundException('Engagement not found');
    const businessUserId =
      typeof engagement.businessId === 'object' && engagement.businessId
        ? String((engagement.businessId as { _id?: unknown })._id)
        : String(engagement.businessId);
    const bookkeeperUserId =
      typeof engagement.bookkeeperId === 'object' && engagement.bookkeeperId
        ? String((engagement.bookkeeperId as { _id?: unknown })._id)
        : String(engagement.bookkeeperId);
    if (
      actor.role !== 'admin' &&
      ![businessUserId, bookkeeperUserId].includes(actor.id)
    )
      throw new ForbiddenException();
    return engagement;
  }
  findAll(actor: JwtPayload) {
    return this.engagements
      .find(
        actor.role === 'admin'
          ? {}
          : { $or: [{ businessId: actor.id }, { bookkeeperId: actor.id }] },
      )
      .populate('businessId', 'firstName lastName profilePicture')
      .populate('bookkeeperId', 'firstName lastName profilePicture')
      .sort({ createdAt: -1 })
      .limit(100);
  }
  /** Whether contracts are signed with DocuSign (true) or a typed signature (false). */
  signingMode() {
    return { method: isDocusignEnabled() ? 'docusign' : 'typed' } as const;
  }

  async sign(
    id: string,
    actor: JwtPayload,
    dto: SignEngagementDto,
    meta: { ip?: string; userAgent?: string } = {},
  ) {
    if (isDocusignEnabled())
      throw new ConflictException(
        'This contract is signed electronically with DocuSign',
      );
    const engagement = await this.findOne(id, actor);
    if (dto.accepted !== true || !dto.signature.trim())
      throw new BadRequestException(
        'Contract acceptance and signature are required',
      );
    const bookkeeperId = this.extractId(engagement.bookkeeperId);
    const businessId = this.extractId(engagement.businessId);
    const isBookkeeper =
      actor.role === 'bookkeeper' && bookkeeperId === actor.id;
    const isBusiness = actor.role === 'business' && businessId === actor.id;
    if (!isBookkeeper && !isBusiness) throw new ForbiddenException();
    return this.applySignature(id, isBookkeeper ? 'bookkeeper' : 'business', {
      signerName: dto.signature.trim(),
      method: 'typed',
      ...meta,
    });
  }

  /**
   * Records one party's signature and moves the contract forward. The status
   * condition makes it idempotent and enforces the order (bookkeeper first),
   * so a repeated DocuSign callback cannot sign twice.
   */
  async applySignature(
    id: string,
    role: 'bookkeeper' | 'business',
    info: SignatureInfo,
  ) {
    const isBookkeeper = role === 'bookkeeper';
    const signedAt = info.providerSignedAt ?? new Date();
    const audit = {
      method: info.method,
      at: new Date(),
      ...(info.ip ? { ip: info.ip.slice(0, 64) } : {}),
      ...(info.userAgent ? { userAgent: info.userAgent.slice(0, 300) } : {}),
      ...(info.providerSignedAt
        ? { providerSignedAt: info.providerSignedAt }
        : {}),
    };
    const result = await this.engagements.findOneAndUpdate(
      { _id: id, status: isBookkeeper ? 'contacted' : 'bookkeeper_signed' },
      {
        $set: isBookkeeper
          ? {
              status: 'bookkeeper_signed',
              bookkeeperSignature: info.signerName,
              bookkeeperSignedAt: signedAt,
              bookkeeperSignatureAudit: audit,
              signingMethod: info.method,
            }
          : {
              status: 'awaiting_payment',
              businessSignature: info.signerName,
              businessSignedAt: signedAt,
              businessSignatureAudit: audit,
            },
      },
      { new: true },
    );
    if (!result)
      throw new ConflictException('Contract cannot be signed at this stage');
    this.events.emit('engagement.signed', {
      ...this.fact(result),
      signerRole: role,
      status: result.status,
    });
    return result;
  }

  async initiatePayment(id: string, actor: JwtPayload) {
    const engagement = await this.findOne(id, actor);
    if (
      actor.role !== 'business' ||
      this.extractId(engagement.businessId) !== actor.id
    )
      throw new ForbiddenException();
    if (
      engagement.status !== 'awaiting_payment' ||
      !engagement.bookkeeperSignedAt ||
      !engagement.businessSignedAt ||
      engagement.paymentStatus === 'paid'
    )
      throw new ConflictException(
        'Both contracts must be signed before payment',
      );
    if (!this.stripe)
      throw new ServiceUnavailableException('Stripe is not configured');
    // One persisted intent per immutable engagement. Retries reuse it, including after failures.
    const intent = engagement.stripePaymentIntentId
      ? await this.stripe.paymentIntents.retrieve(
          engagement.stripePaymentIntentId,
        )
      : await this.stripe.paymentIntents.create(
          {
            amount: engagement.platformFeeCents,
            currency: engagement.currency,
            payment_method_types: ['card'],
            metadata: {
              engagementId: id,
              businessId: actor.id,
              paymentType: 'platform_fee',
            },
          },
          { idempotencyKey: 'engagement-fee-' + id },
        );
    await this.engagements.updateOne(
      { _id: id, status: 'awaiting_payment' },
      { $set: { stripePaymentIntentId: intent.id } },
    );
    return {
      clientSecret: intent.client_secret,
      paymentIntentId: intent.id,
      amount: engagement.platformFeeCents / 100,
      currency: engagement.currency,
    };
  }

  /**
   * A platform-fee payment was refunded in Stripe (dashboard, dispute flow…).
   * Idempotent: only a paid engagement changes, so the refund started by our own
   * dispute resolution (which already sets this) is not applied twice.
   */
  async syncRefund(paymentIntentId: string) {
    const result = await this.engagements.findOneAndUpdate(
      { stripePaymentIntentId: paymentIntentId, paymentStatus: 'paid' },
      { $set: { paymentStatus: 'refunded' } },
      { new: true },
    );
    return result ? String(result._id) : null;
  }

  /** Engagement whose platform fee was paid with this intent, if any. */
  async idByPaymentIntent(paymentIntentId: string) {
    const found = await this.engagements
      .findOne({ stripePaymentIntentId: paymentIntentId })
      .select('_id')
      .lean();
    return found ? String(found._id) : null;
  }

  async confirmPayment(intent: Stripe.PaymentIntent) {
    const id = intent.metadata.engagementId;
    if (!id || !Types.ObjectId.isValid(id))
      throw new BadRequestException('Invalid engagement metadata');
    const engagement = await this.engagements.findById(id);
    if (!engagement || engagement.stripePaymentIntentId !== intent.id)
      throw new ConflictException(
        'Payment intent is not bound to engagement; retry webhook',
      );
    if (
      intent.status !== 'succeeded' ||
      intent.amount !== engagement.platformFeeCents ||
      intent.amount_received !== engagement.platformFeeCents ||
      intent.currency !== engagement.currency ||
      intent.metadata.businessId !== String(engagement.businessId) ||
      !engagement.bookkeeperSignedAt ||
      !engagement.businessSignedAt
    )
      throw new BadRequestException('Payment does not match signed engagement');
    if (engagement.status === 'active' && engagement.paymentStatus === 'paid')
      return;
    const result = await this.engagements.updateOne(
      {
        _id: id,
        status: 'awaiting_payment',
        paymentStatus: 'unpaid',
        stripePaymentIntentId: intent.id,
      },
      {
        $set: {
          status: 'active',
          paymentStatus: 'paid',
          contactUnlocked: true,
          paidAt: new Date(),
        },
      },
    );
    if (!result.modifiedCount)
      throw new ConflictException('Engagement cannot be activated');
    // Emitted only on the transition, so duplicate webhooks don't re-notify.
    this.events.emit('engagement.payment_succeeded', this.fact(engagement));
  }

  private async requireActive(id: string, actor: JwtPayload) {
    const engagement = await this.findOne(id, actor);
    if (!['business', 'bookkeeper'].includes(actor.role))
      throw new ForbiddenException();
    if (
      engagement.status !== 'active' ||
      engagement.paymentStatus !== 'paid' ||
      !engagement.contactUnlocked
    )
      throw new ForbiddenException(
        'Payment must complete before contact or messaging access',
      );
    return engagement;
  }

  async contacts(id: string, actor: JwtPayload) {
    const engagement = await this.requireActive(id, actor);
    const businessUserId = this.extractId(engagement.businessId);
    const bookkeeperUserId = this.extractId(engagement.bookkeeperId);
    const otherId =
      businessUserId === actor.id ? bookkeeperUserId : businessUserId;
    const user = await this.users
      .findById(otherId)
      .select('firstName lastName email phoneNumber');
    const profile =
      businessUserId === actor.id
        ? await this.bookkeepers
            .findOne({ userId: otherId })
            .select('email phoneNumber')
        : await this.businesses
            .findOne({ userId: otherId })
            .select('businessEmail businessPhoneNumber');
    return { user, profile };
  }

  async decline(id: string, actor: JwtPayload, reason?: string) {
    const engagement = await this.findOne(id, actor);
    if (!['contacted', 'bookkeeper_signed'].includes(engagement.status)) {
      throw new ConflictException(
        'Only unsigned pending contracts can be declined',
      );
    }
    const result = await this.engagements.findOneAndUpdate(
      { _id: id, status: { $in: ['contacted', 'bookkeeper_signed'] } },
      {
        $set: {
          status: 'cancelled',
          declinedBy: actor.id,
          declinedAt: new Date(),
          ...(reason?.trim() ? { declineReason: reason.trim() } : {}),
        },
      },
      { new: true },
    );
    if (!result) throw new ConflictException('Engagement status changed');
    this.events.emit('engagement.declined', {
      ...this.fact(result),
      declinedByUserId: actor.id,
    });
    return result;
  }

  async getMessagesInbox(actor: JwtPayload) {
    const filter =
      actor.role === 'admin'
        ? { status: 'active' }
        : {
            status: 'active',
            paymentStatus: 'paid',
            $or: [{ businessId: actor.id }, { bookkeeperId: actor.id }],
          };
    const activeEngagements = await this.engagements
      .find(filter)
      .populate('businessId', 'firstName lastName profilePicture')
      .populate('bookkeeperId', 'firstName lastName profilePicture')
      .sort({ updatedAt: -1 })
      .lean();

    const engagementThreads = await Promise.all(
      activeEngagements.map(async (eng) => {
        const lastMessage = await this.messages
          .findOne({ engagementId: eng._id })
          .sort({ _id: -1 })
          .lean();
        const isBusiness = this.extractId(eng.businessId) === actor.id;
        return {
          engagementId: eng._id,
          projectTitle: eng.projectTitle,
          status: eng.status,
          otherParty: isBusiness ? eng.bookkeeperId : eng.businessId,
          lastMessage,
        };
      }),
    );

    const lastSupportMessage = await this.support.latest(
      actor.role === 'admin' ? undefined : actor.id,
    );

    return {
      supportThread: {
        title: 'Platform Support',
        lastMessage: lastSupportMessage,
      },
      engagements: engagementThreads,
    };
  }

  async listSupportMessages(actor: JwtPayload, targetUserId?: string) {
    const userId = actor.role === 'admin' ? targetUserId : actor.id;
    if (!userId || !Types.ObjectId.isValid(userId)) {
      if (actor.role === 'admin') return this.support.recentAll();
      throw new BadRequestException('Invalid user ID');
    }
    return this.support.thread(userId);
  }

  async sendSupportMessage(
    actor: JwtPayload,
    text: string,
    targetUserId?: string,
  ) {
    if (!text.trim() || text.length > 5000) {
      throw new BadRequestException('Message must contain 1–5000 characters');
    }
    const userId = actor.role === 'admin' ? targetUserId : actor.id;
    if (!userId || !Types.ObjectId.isValid(userId)) {
      throw new BadRequestException(
        'Target userId is required for admin support replies',
      );
    }
    // Delegates to the canonical support store so `fromAdmin`/unread tracking stay consistent.
    return this.support.send(userId, actor, text);
  }

  private extractId(ref: unknown): string {
    if (typeof ref === 'object' && ref && '_id' in ref) {
      return String(ref._id);
    }
    return String(ref);
  }

  async sendMessage(
    id: string,
    actor: JwtPayload,
    text = '',
    attachments: string[] = [],
  ) {
    const engagement = await this.requireActive(id, actor);
    const body = text.trim();
    if (!body && !attachments.length)
      throw new BadRequestException('Write a message or attach a file');
    if (body.length > 5000)
      throw new BadRequestException('Message must contain 1–5000 characters');
    if (attachments.length) {
      // Only files already filed under this engagement can be shared in it.
      const found = await this.vault.countDocuments({
        _id: { $in: attachments },
        engagementId: id,
      });
      if (found !== new Set(attachments).size)
        throw new BadRequestException(
          'Attachments must be files uploaded to this engagement',
        );
    }
    const message = await this.messages.create({
      engagementId: id,
      senderId: actor.id,
      text: body,
      attachments,
    });
    const fact = this.fact(engagement);
    this.events.emit('engagement.message_sent', {
      engagementId: fact.engagementId,
      senderId: actor.id,
      recipientId:
        fact.businessUserId === actor.id
          ? fact.bookkeeperUserId
          : fact.businessUserId,
      projectTitle: fact.projectTitle,
    });
    return (await this.withAttachments([message]))[0];
  }

  /**
   * Messages with their files described as {_id, title, originalName, mime,
   * size}. Storage keys never leave the server; files download through the
   * vault endpoint, which re-checks access.
   */
  private async withAttachments(
    messages: Array<{ toObject(): Record<string, unknown> }>,
  ) {
    const plain = messages.map((m) => m.toObject());
    const ids = [
      ...new Set(
        plain.flatMap((m) =>
          ((m.attachments as Types.ObjectId[]) ?? []).map(String),
        ),
      ),
    ];
    const docs = ids.length
      ? await this.vault.find({ _id: { $in: ids } }).select('title versions')
      : [];
    const byId = new Map(
      docs.map((doc) => {
        const latest = doc.versions[doc.versions.length - 1];
        return [
          String(doc._id),
          {
            _id: doc._id,
            title: doc.title,
            originalName: latest?.originalName,
            mime: latest?.mime,
            size: latest?.size,
          },
        ];
      }),
    );
    return plain.map((m) => ({
      ...m,
      attachments: ((m.attachments as Types.ObjectId[]) ?? [])
        .map((id) => byId.get(String(id)))
        .filter(Boolean),
    }));
  }

  /** 50 messages per page, newest first; pass the oldest id as `before` for earlier ones. */
  async listMessages(id: string, actor: JwtPayload, before?: string) {
    await this.requireActive(id, actor);
    if (before && !Types.ObjectId.isValid(before))
      throw new BadRequestException('Invalid cursor');
    const page = await this.messages
      .find({
        engagementId: id,
        ...(before ? { _id: { $lt: new Types.ObjectId(before) } } : {}),
      })
      .sort({ _id: -1 })
      .limit(50);
    return this.withAttachments(page);
  }

  async inbox(actor: JwtPayload) {
    const memberKey = actor.role === 'business' ? 'businessId' : 'bookkeeperId';
    const engagements = await this.engagements
      .find({
        [memberKey]: actor.id,
        status: 'active',
        paymentStatus: 'paid',
        contactUnlocked: true,
      })
      .select('projectTitle businessId bookkeeperId status')
      .sort({ updatedAt: -1 })
      .limit(100);
    // Bounded inbox. Each thread returns a preview and count for the Messages screen.
    return Promise.all(
      engagements.map(async (engagement) => {
        const [lastMessage, unreadCount] = await Promise.all([
          this.messages
            .findOne({ engagementId: engagement._id })
            .sort({ _id: -1 }),
          this.messages.countDocuments({
            engagementId: engagement._id,
            senderId: { $ne: actor.id },
            readAt: { $exists: false },
          }),
        ]);
        return { engagement, lastMessage, unreadCount };
      }),
    );
  }

  async markMessagesRead(id: string, actor: JwtPayload, through: string) {
    await this.requireActive(id, actor);
    if (!Types.ObjectId.isValid(through))
      throw new BadRequestException('Invalid message cursor');
    const result = await this.messages.updateMany(
      {
        engagementId: id,
        senderId: { $ne: actor.id },
        _id: { $lte: new Types.ObjectId(through) },
        readAt: { $exists: false },
      },
      { $set: { readAt: new Date() } },
    );
    return { markedRead: result.modifiedCount };
  }

  async complete(id: string, actor: JwtPayload) {
    const engagement = await this.findOne(id, actor);
    if (engagement.status !== 'active')
      throw new ConflictException('Only active engagements can be completed');
    if (
      actor.role !== 'admin' &&
      this.extractId(engagement.businessId) !== actor.id
    )
      throw new ForbiddenException();
    const result = await this.engagements.findOneAndUpdate(
      { _id: id, status: 'active' },
      { $set: { status: 'completed', completedAt: new Date() } },
      { new: true },
    );
    if (!result) throw new ConflictException('Engagement status changed');
    this.events.emit('engagement.completed', this.fact(result));
    return result;
  }

  /** Business (or admin) plans milestones; only while the project is running. */
  async addMilestone(id: string, actor: JwtPayload, dto: CreateMilestoneDto) {
    const engagement = await this.findOne(id, actor);
    this.assertCanPlanMilestones(engagement, actor);
    const result = await this.engagements.findOneAndUpdate(
      { _id: id, status: 'active' },
      { $push: { milestones: { ...dto, status: 'pending' } } },
      { new: true },
    );
    if (!result) throw new ConflictException('Engagement status changed');
    return result;
  }

  async updateMilestone(
    id: string,
    milestoneId: string,
    actor: JwtPayload,
    dto: UpdateMilestoneDto,
  ) {
    const engagement = await this.findOne(id, actor);
    if (!Types.ObjectId.isValid(milestoneId))
      throw new BadRequestException('Invalid milestone ID');
    if (engagement.status !== 'active')
      throw new ConflictException('Milestones can only change while active');
    const milestone = engagement.milestones?.find(
      (m) => String(m._id) === milestoneId,
    );
    if (!milestone) throw new NotFoundException('Milestone not found');
    const isBookkeeper =
      actor.role === 'bookkeeper' &&
      this.extractId(engagement.bookkeeperId) === actor.id;
    // The bookkeeper reports progress; planning fields belong to the business.
    if (!isBookkeeper) this.assertCanPlanMilestones(engagement, actor);
    if (
      isBookkeeper &&
      (dto.title !== undefined ||
        dto.description !== undefined ||
        dto.dueDate !== undefined)
    )
      throw new ForbiddenException(
        'Only the business owner can edit milestone details',
      );
    const set: Record<string, unknown> = {};
    for (const key of ['title', 'description', 'dueDate'] as const)
      if (dto[key] !== undefined) set[`milestones.$.${key}`] = dto[key];
    const unset: Record<string, ''> = {};
    if (dto.status) {
      set['milestones.$.status'] = dto.status;
      if (dto.status === 'done') set['milestones.$.completedAt'] = new Date();
      else unset['milestones.$.completedAt'] = '';
    }
    if (!Object.keys(set).length && !Object.keys(unset).length)
      throw new BadRequestException('Nothing to update');
    const result = await this.engagements.findOneAndUpdate(
      { _id: id, status: 'active', 'milestones._id': milestoneId },
      {
        ...(Object.keys(set).length ? { $set: set } : {}),
        ...(Object.keys(unset).length ? { $unset: unset } : {}),
      },
      { new: true },
    );
    if (!result) throw new ConflictException('Engagement status changed');
    return result;
  }

  async removeMilestone(id: string, milestoneId: string, actor: JwtPayload) {
    const engagement = await this.findOne(id, actor);
    this.assertCanPlanMilestones(engagement, actor);
    if (!Types.ObjectId.isValid(milestoneId))
      throw new BadRequestException('Invalid milestone ID');
    const result = await this.engagements.findOneAndUpdate(
      { _id: id, status: 'active' },
      { $pull: { milestones: { _id: milestoneId } } },
      { new: true },
    );
    if (!result) throw new ConflictException('Engagement status changed');
    return result;
  }

  private assertCanPlanMilestones(
    engagement: EngagementDocument,
    actor: JwtPayload,
  ) {
    const isBusiness =
      actor.role === 'business' &&
      this.extractId(engagement.businessId) === actor.id;
    if (actor.role !== 'admin' && !isBusiness)
      throw new ForbiddenException(
        'Only the business owner can plan milestones',
      );
    if (engagement.status !== 'active')
      throw new ConflictException('Milestones can only change while active');
  }

  /** Admin: refund the platform fee through Stripe and close the engagement. */
  async refundFee(id: string) {
    if (!Types.ObjectId.isValid(id))
      throw new BadRequestException('Invalid engagement ID');
    const engagement = await this.engagements.findById(id);
    if (!engagement) throw new NotFoundException('Engagement not found');
    if (engagement.paymentStatus === 'refunded')
      throw new ConflictException('The platform fee was already refunded');
    if (
      engagement.paymentStatus !== 'paid' ||
      !engagement.stripePaymentIntentId
    )
      throw new ConflictException('There is no paid platform fee to refund');
    if (!this.stripe)
      throw new ServiceUnavailableException('Stripe is not configured');
    await this.stripe.refunds.create(
      { payment_intent: engagement.stripePaymentIntentId },
      { idempotencyKey: `engagement-refund-${id}` },
    );
    const result = await this.engagements.findByIdAndUpdate(
      id,
      {
        $set: {
          paymentStatus: 'refunded',
          contactUnlocked: false,
          status: 'cancelled',
        },
      },
      { new: true },
    );
    return result!;
  }
}
