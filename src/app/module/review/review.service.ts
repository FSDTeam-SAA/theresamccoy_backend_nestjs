import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { DomainEvents } from '../../events/domain-events';
import { JwtPayload } from '../../middlewares/auth.guard';
import { Engagement } from '../engagement/entities/engagement.entity';
import { CreateReviewDto, REVIEW_CYCLES, ReviewCycle } from './dto/review.dto';
import { Review, ReviewDocument } from './entities/review.entity';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Days after the platform fee is paid before each check-in opens. */
export const CYCLE_AFTER_DAYS: Record<ReviewCycle, number> = {
  '30_day': 30,
  '90_day': 90,
  final: 0,
};
const DIMENSIONS = [
  'communication',
  'accuracy',
  'timeliness',
  'expertise',
] as const;

interface CycleFacts {
  status: string;
  paidAt?: Date;
}

/** Whether a review cycle may be submitted for this engagement right now. */
export function cycleOpen(
  cycle: ReviewCycle,
  e: CycleFacts,
  now = Date.now(),
): { open: boolean; reason?: string } {
  if (cycle === 'final')
    return e.status === 'completed'
      ? { open: true }
      : { open: false, reason: 'Complete the engagement before reviewing' };
  if (!['active', 'completed'].includes(e.status))
    return { open: false, reason: 'The project has not started yet' };
  const days = CYCLE_AFTER_DAYS[cycle];
  if (!e.paidAt || now - new Date(e.paidAt).getTime() < days * DAY_MS)
    return {
      open: false,
      reason: `The ${days}-day review opens ${days} days after the project starts`,
    };
  return { open: true };
}

@Injectable()
export class ReviewService implements OnModuleInit {
  private readonly logger = new Logger(ReviewService.name);

  constructor(
    @InjectModel(Review.name) private readonly reviews: Model<ReviewDocument>,
    @InjectModel(Engagement.name)
    private readonly engagements: Model<Engagement>,
    private readonly events: DomainEvents,
  ) {}

  /** The old one-review-per-engagement index would block 30/90-day reviews. */
  async onModuleInit() {
    try {
      await this.reviews.collection.dropIndex('engagementId_1_reviewerId_1');
    } catch {
      // Already gone (new database) — nothing to do.
    }
    await this.reviews.syncIndexes().catch((e) => {
      this.logger.warn(`Review index sync failed: ${String(e)}`);
    });
  }

  async create(dto: CreateReviewDto, actor: JwtPayload) {
    const cycle: ReviewCycle = dto.cycle ?? 'final';
    const engagement = await this.engagements.findById(dto.engagementId);
    if (!engagement) throw new NotFoundException('Engagement not found');
    const participants = [
      String(engagement.businessId),
      String(engagement.bookkeeperId),
    ];
    if (!participants.includes(actor.id)) throw new ForbiddenException();
    const gate = cycleOpen(cycle, engagement);
    if (!gate.open) throw new ConflictException(gate.reason);
    const revieweeId =
      String(engagement.businessId) === actor.id
        ? engagement.bookkeeperId
        : engagement.businessId;
    try {
      const review = await this.reviews.create({
        ...dto,
        cycle,
        reviewerId: actor.id,
        revieweeId,
      });
      this.events.emit('review.created', {
        reviewId: String(review._id),
        engagementId: String(engagement._id),
        revieweeId: String(revieweeId),
        rating: review.rating,
      });
      return review;
    } catch (error) {
      if ((error as { code?: number }).code === 11000)
        throw new ConflictException(
          `You already submitted the ${cycle.replace('_', '-')} review for this engagement`,
        );
      throw error;
    }
  }

  /** Check-ins the caller can submit now and hasn't yet. */
  async due(actor: JwtPayload) {
    const mine = await this.engagements
      .find({
        $or: [{ businessId: actor.id }, { bookkeeperId: actor.id }],
        status: { $in: ['active', 'completed'] },
      })
      .select('projectTitle status paidAt businessId bookkeeperId')
      .lean();
    if (!mine.length) return [];
    const done = await this.reviews
      .find({
        reviewerId: actor.id,
        engagementId: { $in: mine.map((e) => e._id) },
      })
      .select('engagementId cycle')
      .lean();
    const submitted = new Set(
      done.map((r) => `${String(r.engagementId)}:${r.cycle}`),
    );
    const out: {
      engagementId: string;
      projectTitle?: string;
      cycle: ReviewCycle;
    }[] = [];
    for (const e of mine)
      for (const cycle of REVIEW_CYCLES)
        if (
          cycleOpen(cycle, e).open &&
          !submitted.has(`${String(e._id)}:${cycle}`)
        )
          out.push({
            engagementId: String(e._id),
            projectTitle: e.projectTitle,
            cycle,
          });
    return out;
  }

  async listForUser(userId: string) {
    if (!Types.ObjectId.isValid(userId))
      throw new BadRequestException('Invalid user ID');
    const dimensionAverages = Object.fromEntries(
      DIMENSIONS.map((d) => [d, { $avg: `$ratings.${d}` }]),
    );
    const [data, summary] = await Promise.all([
      this.reviews
        .find({ revieweeId: userId })
        .populate('reviewerId', 'firstName lastName profilePicture')
        .populate('engagementId', 'projectTitle')
        .sort({ createdAt: -1 }),
      this.reviews.aggregate([
        { $match: { revieweeId: new Types.ObjectId(userId) } },
        {
          $group: {
            _id: null,
            averageRating: { $avg: '$rating' },
            totalReviews: { $sum: 1 },
            ...dimensionAverages,
          },
        },
      ]),
    ]);
    const s = summary[0] as Record<string, number | null> | undefined;
    return {
      data,
      summary: {
        averageRating: s?.averageRating ?? 0,
        totalReviews: s?.totalReviews ?? 0,
        dimensions: Object.fromEntries(
          DIMENSIONS.map((d) => [d, s?.[d] ?? null]),
        ),
      },
    };
  }
}
