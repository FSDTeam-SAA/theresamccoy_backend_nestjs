import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  Bookkeeper,
  BookkeeperStatus,
} from '../bookkeeper/entities/bookkeeper.entity';
import { Certificate } from '../certificate/entities/certificate.entity';
import { ApplicationForm } from '../application/entities/application-form.entity';
import {
  ApplicationSubmission,
  SubmissionStatus,
} from '../application/entities/application-submission.entity';
import {
  Course,
  CourseEnrollment,
  CourseProgress,
  QuizAttempt,
} from '../course/entities/course.entity';
import { Engagement } from '../engagement/entities/engagement.entity';
import { Payment } from '../payment/entities/payment.entity';
import { Request } from '../request/entities/request.entity';
import { User } from '../user/entities/user.entity';

export const REPORTS = [
  'funnel',
  'revenue',
  'training',
  'assessments',
  'fees',
] as const;

export interface FeeFilters {
  /** ISO date; engagements signed on or after it. */
  from?: string;
  /** ISO date; engagements signed before it. */
  to?: string;
  paymentStatus?: 'unpaid' | 'paid' | 'refunded';
}

const FEE_STATUSES = ['unpaid', 'paid', 'refunded'];

type PersonRef = { firstName?: string; lastName?: string } | null | undefined;
const personName = (p: PersonRef) =>
  `${p?.firstName ?? ''} ${p?.lastName ?? ''}`.trim();

/** One ledger row per engagement: what was agreed, what the platform earned, what was returned. */
export function feeRow(e: {
  _id: unknown;
  projectTitle?: string;
  status: string;
  paymentStatus: string;
  projectValueCents?: number;
  platformFeeCents?: number;
  businessSignedAt?: Date;
  paidAt?: Date;
  businessId?: PersonRef;
  bookkeeperId?: PersonRef;
}): Row {
  const value = e.projectValueCents ?? 0;
  const fee = e.platformFeeCents ?? 0;
  return {
    engagementId: String(e._id),
    project: e.projectTitle ?? '',
    business: personName(e.businessId),
    bookkeeper: personName(e.bookkeeperId),
    status: e.status,
    paymentStatus: e.paymentStatus,
    projectValue: round2(value / 100),
    platformFee: round2(fee / 100),
    feePercent: value ? round2((fee / value) * 100) : null,
    signedAt: e.businessSignedAt ? e.businessSignedAt.toISOString() : null,
    paidAt: e.paidAt ? e.paidAt.toISOString() : null,
    refundedFee: e.paymentStatus === 'refunded' ? round2(fee / 100) : 0,
  };
}
export type ReportName = (typeof REPORTS)[number];
export type Row = Record<string, string | number | null>;

const pct = (part: number, whole: number) =>
  whole === 0 ? null : Math.round((part / whole) * 1000) / 10;
const round2 = (n: number) => Math.round(n * 100) / 100;

@Injectable()
export class AnalyticsService {
  constructor(
    @InjectModel(User.name) private readonly users: Model<User>,
    @InjectModel(Bookkeeper.name)
    private readonly bookkeepers: Model<Bookkeeper>,
    @InjectModel(ApplicationSubmission.name)
    private readonly submissions: Model<ApplicationSubmission>,
    @InjectModel(ApplicationForm.name)
    private readonly forms: Model<ApplicationForm>,
    @InjectModel(Request.name) private readonly requests: Model<Request>,
    @InjectModel(Engagement.name)
    private readonly engagements: Model<Engagement>,
    @InjectModel(Payment.name) private readonly payments: Model<Payment>,
    @InjectModel(Course.name) private readonly courses: Model<Course>,
    @InjectModel(CourseEnrollment.name)
    private readonly enrollments: Model<CourseEnrollment>,
    @InjectModel(CourseProgress.name)
    private readonly progress: Model<CourseProgress>,
    @InjectModel(QuizAttempt.name)
    private readonly attempts: Model<QuizAttempt>,
    @InjectModel(Certificate.name)
    private readonly certificates: Model<Certificate>,
  ) {}

  run(name: string, year?: number, filters: FeeFilters = {}): Promise<Row[]> {
    switch (name as ReportName) {
      case 'fees':
        return this.fees(filters);
      case 'funnel':
        return this.funnel();
      case 'revenue':
        return this.revenue(year);
      case 'training':
        return this.training();
      case 'assessments':
        return this.assessments();
      default:
        throw new BadRequestException(
          `Unknown report. Use one of: ${REPORTS.join(', ')}`,
        );
    }
  }

  /**
   * Commission and broker-fee ledger (proposal: "payment, commission & broker
   * fee tracking"): every engagement with its fee, newest first, up to 1,000.
   */
  async fees(filters: FeeFilters = {}): Promise<Row[]> {
    const where: Record<string, unknown> = {};
    const dates: Record<string, Date> = {};
    for (const [key, field] of [
      ['from', '$gte'],
      ['to', '$lt'],
    ] as const) {
      const raw = filters[key];
      if (!raw) continue;
      const date = new Date(raw);
      if (Number.isNaN(date.getTime()))
        throw new BadRequestException(`${key} must be a valid date`);
      dates[field] = date;
    }
    if (Object.keys(dates).length) where.businessSignedAt = dates;
    if (filters.paymentStatus) {
      if (!FEE_STATUSES.includes(filters.paymentStatus))
        throw new BadRequestException(
          `paymentStatus must be one of ${FEE_STATUSES.join(', ')}`,
        );
      where.paymentStatus = filters.paymentStatus;
    }
    const engagements = await this.engagements
      .find(where)
      .populate('businessId', 'firstName lastName')
      .populate('bookkeeperId', 'firstName lastName')
      .sort({ createdAt: -1 })
      .limit(1000)
      .lean();
    return engagements.map((e) =>
      feeRow(e as unknown as Parameters<typeof feeRow>[0]),
    );
  }

  /** Bookkeeper journey, each stage counted once per person. */
  async funnel(): Promise<Row[]> {
    const [
      registered,
      applied,
      assessed,
      approved,
      matched,
      engaged,
      completed,
    ] = await Promise.all([
      this.users.countDocuments({ role: 'bookkeeper' }),
      this.bookkeepers.countDocuments({ applicationStatus: 'submitted' }),
      this.submissions
        .distinct('userId', { status: { $ne: SubmissionStatus.DRAFT } })
        .then((x) => x.length),
      this.bookkeepers.countDocuments({ status: BookkeeperStatus.APPROVED }),
      this.requests.distinct('bookkeeperId').then((x) => x.length),
      this.engagements
        .distinct('bookkeeperId', {
          paymentStatus: { $in: ['paid', 'refunded'] },
        })
        .then((x) => x.length),
      this.engagements
        .distinct('bookkeeperId', { status: 'completed' })
        .then((x) => x.length),
    ]);
    const stages: [string, number][] = [
      ['Registered', registered],
      ['Application submitted', applied],
      ['Assessment submitted', assessed],
      ['Approved for marketplace', approved],
      ['Received an interview request', matched],
      ['Hired (fee paid)', engaged],
      ['Completed a project', completed],
    ];
    return stages.map(([stage, count], i) => ({
      stage,
      count,
      percentOfRegistered: pct(count, registered),
      percentOfPreviousStage: i === 0 ? null : pct(count, stages[i - 1][1]),
    }));
  }

  /** Monthly subscription and placement-fee revenue for one year. */
  async revenue(year = new Date().getFullYear()): Promise<Row[]> {
    if (!Number.isInteger(year) || year < 2000 || year > 2200)
      throw new BadRequestException('Year must be between 2000 and 2200');
    const from = new Date(Date.UTC(year, 0, 1));
    const to = new Date(Date.UTC(year + 1, 0, 1));
    const [subs, fees, refunds] = await Promise.all([
      this.payments.aggregate<{ _id: number; total: number }>([
        { $match: { status: 'completed', createdAt: { $gte: from, $lt: to } } },
        {
          $group: { _id: { $month: '$createdAt' }, total: { $sum: '$amount' } },
        },
      ]),
      this.engagements.aggregate<{ _id: number; total: number; count: number }>(
        [
          {
            $match: { paymentStatus: 'paid', paidAt: { $gte: from, $lt: to } },
          },
          {
            $group: {
              _id: { $month: '$paidAt' },
              total: { $sum: { $divide: ['$platformFeeCents', 100] } },
              count: { $sum: 1 },
            },
          },
        ],
      ),
      this.engagements.aggregate<{ _id: number; total: number }>([
        {
          $match: {
            paymentStatus: 'refunded',
            updatedAt: { $gte: from, $lt: to },
          },
        },
        {
          $group: {
            _id: { $month: '$updatedAt' },
            total: { $sum: { $divide: ['$platformFeeCents', 100] } },
          },
        },
      ]),
    ]);
    const months = [
      'Jan',
      'Feb',
      'Mar',
      'Apr',
      'May',
      'Jun',
      'Jul',
      'Aug',
      'Sep',
      'Oct',
      'Nov',
      'Dec',
    ];
    return months.map((month, i) => {
      const subscriptions = round2(
        subs.find((s) => s._id === i + 1)?.total ?? 0,
      );
      const placementFees = round2(
        fees.find((f) => f._id === i + 1)?.total ?? 0,
      );
      const refunded = round2(refunds.find((r) => r._id === i + 1)?.total ?? 0);
      return {
        month,
        subscriptions,
        placementFees,
        placementsPaid: fees.find((f) => f._id === i + 1)?.count ?? 0,
        refundedFees: refunded,
        netRevenue: round2(subscriptions + placementFees - refunded),
      };
    });
  }

  /** One row per course. */
  async training(): Promise<Row[]> {
    const courses = await this.courses
      .find()
      .select('name status modules')
      .lean();
    return Promise.all(
      courses.map(async (course) => {
        const lessonIds = (course.modules ?? []).flatMap((m) =>
          m.lessons.map((l) => String(l._id)),
        );
        const [enrolled, progresses, certs, quiz] = await Promise.all([
          this.enrollments.countDocuments({ courseId: course._id }),
          this.progress
            .find({ courseId: course._id })
            .select('completedLessonIds')
            .lean(),
          this.certificates.countDocuments({ courseId: course._id }),
          this.attempts.aggregate<{ avg: number }>([
            { $match: { courseId: course._id } },
            { $group: { _id: null, avg: { $avg: '$score' } } },
          ]),
        ]);
        const completed = progresses.filter(
          (p) =>
            lessonIds.length > 0 &&
            lessonIds.every((id) =>
              p.completedLessonIds.map(String).includes(id),
            ),
        ).length;
        return {
          course: course.name,
          status: course.status,
          lessons: lessonIds.length,
          enrolled,
          completed,
          completionRate: pct(completed, enrolled),
          averageQuizScore: quiz[0] ? Math.round(quiz[0].avg) : null,
          certificatesIssued: certs,
        };
      }),
    );
  }

  /** One row per assessment form, with a score histogram. */
  async assessments(): Promise<Row[]> {
    const forms = await this.forms.find().select('title status').lean();
    return Promise.all(
      forms.map(async (form) => {
        const submitted = await this.submissions
          .find({ formId: form._id, status: { $ne: SubmissionStatus.DRAFT } })
          .select('status score')
          .lean();
        const scores = submitted
          .map((s) => s.score)
          .filter((n): n is number => typeof n === 'number');
        const bucket = (lo: number, hi: number) =>
          scores.filter((n) => n >= lo && n < hi).length;
        return {
          assessment: form.title,
          status: form.status,
          submissions: submitted.length,
          approved: submitted.filter(
            (s) => s.status === SubmissionStatus.APPROVED,
          ).length,
          rejected: submitted.filter(
            (s) => s.status === SubmissionStatus.REJECTED,
          ).length,
          awaitingReview: submitted.filter(
            (s) => s.status === SubmissionStatus.SUBMITTED,
          ).length,
          averageScore: scores.length
            ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length)
            : null,
          scores0to59: bucket(0, 60),
          scores60to79: bucket(60, 80),
          scores80to100: bucket(80, 101),
        };
      }),
    );
  }
}
