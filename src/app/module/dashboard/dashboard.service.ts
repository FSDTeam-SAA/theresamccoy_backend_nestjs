import { CourseService } from '../course/course.service';
import { ApplicationFormService } from '../application/application-form.service';
import { SupportService } from '../support/support.service';
import { EngagementService } from '../engagement/engagement.service';
import { JwtPayload } from '../../middlewares/auth.guard';
import { BadRequestException, Injectable } from '@nestjs/common';

import { InjectModel } from '@nestjs/mongoose';
import { User, UserDocument } from '../user/entities/user.entity';
import { Model, Types } from 'mongoose';
import { Payment, PaymentDocument } from '../payment/entities/payment.entity';
import {
  ApplicationForm,
  FormStatus,
} from '../application/entities/application-form.entity';
import {
  ApplicationSubmission,
  SubmissionStatus,
} from '../application/entities/application-submission.entity';
import { Bookkeeper } from '../bookkeeper/entities/bookkeeper.entity';
import { Businesswoner } from '../businesswoner/entities/businesswoner.entity';
import {
  Course,
  CourseEnrollment,
  CourseProgress,
} from '../course/entities/course.entity';
import {
  Engagement,
  EngagementMessage,
} from '../engagement/entities/engagement.entity';
import { MeetingSchedule } from '../meeting-schedule/entities/meeting-schedule.entity';
import { Review } from '../review/entities/review.entity';
import { Request } from '../request/entities/request.entity';

@Injectable()
export class DashboardService {
  constructor(
    private readonly courseService: CourseService,
    private readonly formService: ApplicationFormService,
    @InjectModel(CourseProgress.name)
    private readonly progress: Model<CourseProgress>,
    private readonly support: SupportService,
    private readonly engagementService: EngagementService,
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectModel(Payment.name)
    private readonly paymentModel: Model<PaymentDocument>,
    @InjectModel(ApplicationForm.name)
    private readonly applicationForms: Model<ApplicationForm>,
    @InjectModel(ApplicationSubmission.name)
    private readonly applications: Model<ApplicationSubmission>,
    @InjectModel(Bookkeeper.name)
    private readonly bookkeepers: Model<Bookkeeper>,
    @InjectModel(Businesswoner.name)
    private readonly businesses: Model<Businesswoner>,
    @InjectModel(Course.name) private readonly courses: Model<Course>,
    @InjectModel(CourseEnrollment.name)
    private readonly enrollments: Model<CourseEnrollment>,
    @InjectModel(CourseProgress.name)
    private readonly courseProgress: Model<CourseProgress>,
    @InjectModel(Engagement.name)
    private readonly engagements: Model<Engagement>,
    @InjectModel(EngagementMessage.name)
    private readonly engagementMessages: Model<EngagementMessage>,
    @InjectModel(MeetingSchedule.name)
    private readonly meetings: Model<MeetingSchedule>,
    @InjectModel(Review.name) private readonly reviews: Model<Review>,
    @InjectModel(Request.name) private readonly requests: Model<Request>,
  ) {}

  async myOverview(actor: JwtPayload) {
    const isBusiness = actor.role === 'business';
    const [
      profile,
      contracts,
      inbox,
      training,
      applications,
      supportUnread,
      assessments,
      learning,
    ] = await Promise.all([
      isBusiness
        ? this.businesses.findOne({ userId: actor.id })
        : this.bookkeepers.findOne({ userId: actor.id }),
      this.engagements
        .find({ [isBusiness ? 'businessId' : 'bookkeeperId']: actor.id })
        .sort({ createdAt: -1 })
        .limit(100),
      this.engagementService.inbox(actor),
      isBusiness
        ? []
        : this.progress
            .find({ userId: actor.id })
            .populate(
              'courseId',
              'name modules._id modules.name modules.lessons._id',
            ),
      isBusiness
        ? []
        : this.applications
            .find({ userId: actor.id })
            .select('formId status score submittedAt')
            .sort({ createdAt: -1 })
            .limit(10),
      this.support.unread(actor.id),
      isBusiness ? [] : this.formService.publishedForms(actor.id),
      isBusiness ? null : this.courseService.learningOverview(actor.id),
    ]);
    const details = profile as unknown as Bookkeeper | null;
    const completionItems = isBusiness
      ? []
      : [
          {
            key: 'personalInformation',
            complete: !!details?.firstName && !!details?.lastName,
          },
          {
            key: 'professionalBio',
            complete: !!details?.professionalBio?.trim(),
          },
          {
            key: 'workExperience',
            complete:
              details?.yearsOfExperience != null || !!details?.experience,
          },
          { key: 'skills', complete: !!details?.skills?.length },
          {
            key: 'certifications',
            complete: !!details?.certifications?.length,
          },
          { key: 'portfolio', complete: !!details?.portfolio?.length },
          {
            key: 'hourlyRate',
            complete: details?.hourlyRate != null && details.hourlyRate > 0,
          },
          { key: 'resume', complete: !!details?.uploadResume },
        ];
    const scored = (applications as ApplicationSubmission[]).filter((item) =>
      ['reviewed', 'approved', 'rejected'].includes(item.status),
    );
    return {
      profileCompletion: isBusiness
        ? null
        : {
            percentage: Math.round(
              (completionItems.filter((item) => item.complete).length /
                completionItems.length) *
                100,
            ),
            items: completionItems,
          },
      marketplaceStatus: details?.status ?? 'not_started',
      assessmentScore: isBusiness ? null : (scored[0]?.score ?? null),
      assessments,
      learning,
      profile,
      contracts,
      activeEngagements: contracts.filter((item) => item.status === 'active')
        .length,
      supportUnread,
      unreadMessages:
        supportUnread +
        inbox.reduce((sum, thread) => sum + thread.unreadCount, 0),
      recentMessages: inbox.filter((thread) => thread.lastMessage).slice(0, 5),
      training,
      applications,
    };
  }

  async dashboardOverView() {
    const [
      totalUser,
      activeUser,
      suspended,
      bookkeepers,
      businesses,
      admins,
      applications,
      pendingApplications,
      courses,
      enrollments,
      engagements,
      activeEngagements,
      reviews,
      requests,
      pendingRequests,
      recentApplications,
    ] = await Promise.all([
      this.userModel.countDocuments(),
      this.userModel.countDocuments({ status: 'active' }),
      this.userModel.countDocuments({ status: 'suspended' }),
      this.userModel.countDocuments({ role: 'bookkeeper' }),
      this.userModel.countDocuments({ role: 'business' }),
      this.userModel.countDocuments({ role: 'admin' }),
      this.applications.countDocuments({
        status: { $ne: SubmissionStatus.DRAFT },
      }),
      this.applications.countDocuments({ status: SubmissionStatus.SUBMITTED }),
      this.courses.countDocuments(),
      this.enrollments.countDocuments(),
      this.engagements.countDocuments(),
      this.engagements.countDocuments({ status: 'active' }),
      this.reviews.countDocuments(),
      this.requests.countDocuments(),
      this.requests.countDocuments({ status: 'pending' }),
      this.applications
        .find({ status: { $ne: SubmissionStatus.DRAFT } })
        .select('candidateName positionName status score submittedAt')
        .sort({ createdAt: -1 })
        .limit(5)
        .lean(),
    ]);

    const totalEarning = await this.paymentModel.aggregate([
      {
        $match: {
          status: 'completed',
        },
      },
      {
        $group: {
          _id: null,
          total: { $sum: '$amount' },
        },
      },
    ]);

    const placement = await this.engagements.aggregate([
      { $match: { paymentStatus: 'paid' } },
      { $group: { _id: null, cents: { $sum: '$platformFeeCents' } } },
    ]);
    const placementFees = (placement[0]?.cents ?? 0) / 100;
    return {
      subscriptionEarnings: totalEarning[0]?.total || 0,
      placementFees,
      totalUser,
      activeUser,
      suspended,
      totalEarning: (totalEarning[0]?.total || 0) + placementFees,
      users: {
        total: totalUser,
        active: activeUser,
        suspended,
        bookkeepers,
        businesses,
        admins,
      },
      applications: { total: applications, pending: pendingApplications },
      training: { courses, enrollments },
      engagements: { total: engagements, active: activeEngagements },
      reviews,
      requests: { total: requests, pending: pendingRequests },
      recentApplications,
    };
  }

  async getTotalEarningChart(year?: number) {
    const targetYear = year ?? new Date().getFullYear();
    if (!Number.isInteger(targetYear) || targetYear < 2000 || targetYear > 2200)
      throw new BadRequestException('Year must be between 2000 and 2200');

    const result = await this.paymentModel.aggregate([
      {
        $match: {
          status: 'completed',
          createdAt: {
            $gte: new Date(`${targetYear}-01-01`),
            $lt: new Date(`${targetYear + 1}-01-01T00:00:00Z`),
          },
        },
      },
      {
        $group: {
          _id: { month: { $month: '$createdAt' } },
          totalRevenue: { $sum: '$amount' },
        },
      },
      { $sort: { '_id.month': 1 } },
    ]);

    const placement = await this.engagements.aggregate([
      {
        $match: {
          paymentStatus: 'paid',
          paidAt: {
            $gte: new Date(Date.UTC(targetYear, 0, 1)),
            $lt: new Date(Date.UTC(targetYear + 1, 0, 1)),
          },
        },
      },
      {
        $group: {
          _id: { month: { $month: '$paidAt' } },
          totalRevenue: { $sum: { $divide: ['$platformFeeCents', 100] } },
        },
      },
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

    const chartData = months.map((label, i) => {
      const found = result.find((r) => r._id.month === i + 1);
      const totalRevenue = found
        ? Number(Number(found.totalRevenue).toFixed(2))
        : 0;
      const feeRevenue =
        placement.find((item) => item._id.month === i + 1)?.totalRevenue ?? 0;
      return {
        month: label,
        totalRevenue: Number((totalRevenue + feeRevenue).toFixed(2)),
        subscriptionRevenue: totalRevenue,
        placementFeeRevenue: feeRevenue,
      };
    });

    const totalYearRevenue = chartData.reduce((s, d) => s + d.totalRevenue, 0);

    return {
      year: targetYear,
      summary: {
        totalRevenue: Number(totalYearRevenue.toFixed(2)),
      },
      chartData,
    };
  }

  async bookkeeperOverview(userId: string) {
    const [
      bookkeeper,
      publishedForms,
      mySubmissions,
      enrollments,
      progressList,
      myEngagements,
    ] = await Promise.all([
      this.bookkeepers.findOne({ userId }).lean(),
      this.applicationForms
        .find({ status: FormStatus.PUBLISHED, isActive: true })
        .select('title description')
        .sort({ createdAt: 1 })
        .lean(),
      this.applications.find({ userId }).sort({ submittedAt: -1 }).lean(),
      this.enrollments.find({ userId }).lean(),
      this.courseProgress.find({ userId }).lean(),
      this.engagements
        .find({ bookkeeperId: userId })
        .populate('businessId', 'firstName lastName profilePicture')
        .sort({ updatedAt: -1 })
        .lean(),
    ]);

    const enrolledCourseIds = enrollments.map((e) => e.courseId);
    const enrolledCourses = await this.courses
      .find({ _id: { $in: enrolledCourseIds }, status: 'published' })
      .select('name modules')
      .lean();

    const progressMap = new Map(
      progressList.map((p) => [String(p.courseId), p]),
    );
    let totalLessons = 0;
    let completedLessons = 0;
    let completedCourses = 0;
    for (const course of enrolledCourses) {
      const courseLessonIds = (course.modules ?? []).flatMap((m) =>
        (m.lessons ?? []).map((l) => String(l._id)),
      );
      totalLessons += courseLessonIds.length;
      const doneSet = new Set(
        (progressMap.get(String(course._id))?.completedLessonIds ?? []).map(
          String,
        ),
      );
      const doneCount = courseLessonIds.filter((id) => doneSet.has(id)).length;
      completedLessons += doneCount;
      if (courseLessonIds.length > 0 && doneCount === courseLessonIds.length) {
        completedCourses += 1;
      }
    }

    const checklist = {
      workExperience: Boolean(
        bookkeeper?.experience ||
        bookkeeper?.bookkeeperBackground ||
        (bookkeeper?.workHistory?.length ?? 0) > 0,
      ),
      certifications: (bookkeeper?.certifications?.length ?? 0) > 0,
      portfolioSamples: (bookkeeper?.portfolio?.length ?? 0) > 0,
      hourlyRateSet: Boolean(
        (bookkeeper?.hourlyRate ?? 0) > 0 || bookkeeper?.hourRateRange,
      ),
    };
    const completedChecklistCount =
      Object.values(checklist).filter(Boolean).length;
    const profileCompletionPercentage = Math.round(
      (completedChecklistCount / 4) * 100,
    );

    const subByForm = new Map(mySubmissions.map((s) => [String(s.formId), s]));
    const assessments = publishedForms.map((f) => {
      const sub = subByForm.get(String(f._id));
      return {
        formId: f._id,
        title: f.title,
        status: sub?.status ?? 'not_started',
        score: sub?.score ?? null,
      };
    });
    const latestScored = mySubmissions.find(
      (s) => s.status !== SubmissionStatus.DRAFT && typeof s.score === 'number',
    );

    const activeEngagements = myEngagements.filter(
      (e) => e.status === 'active',
    );
    const recentMessages = await this.getRecentMessagesForEngagements(
      activeEngagements.map((e) => e._id),
    );
    const pendingRequestsCount = bookkeeper
      ? await this.requests.countDocuments({
          bookkeeperId: bookkeeper._id,
          status: 'pending',
        })
      : 0;

    return {
      bookkeeperId: bookkeeper?._id ?? null,
      marketplaceStatus: bookkeeper?.status ?? 'not_started',
      availability: bookkeeper?.availability ?? null,
      vettingStatus: bookkeeper?.status ?? 'not_started',
      assessmentScore: latestScored?.score ?? null,
      profileCompletion: {
        percentage: profileCompletionPercentage,
        checklist,
      },
      trainingProgress: {
        enrolledCourses: enrolledCourses.length,
        completedCourses,
        totalLessons,
        completedLessons,
        remainingLessons: Math.max(totalLessons - completedLessons, 0),
        percentage:
          totalLessons === 0
            ? 0
            : Math.round((completedLessons / totalLessons) * 100),
      },
      assessments,
      activeProjectsCount: activeEngagements.length,
      pendingRequestsCount,
      recentMessages,
    };
  }

  async businessOverview(userId: string) {
    const [business, myEngagements] = await Promise.all([
      this.businesses.findOne({ userId }).lean(),
      this.engagements
        .find({ businessId: userId })
        .populate('bookkeeperId', 'firstName lastName profilePicture')
        .sort({ updatedAt: -1 })
        .lean(),
    ]);

    const [pendingRequestsCount, upcomingMeetingsCount] = business
      ? await Promise.all([
          this.requests.countDocuments({
            businessId: business._id,
            status: 'pending',
          }),
          this.meetings.countDocuments({
            businessId: business._id,
            status: 'scheduled',
          }),
        ])
      : [0, 0];

    const activeEngagements = myEngagements.filter(
      (e) => e.status === 'active',
    );
    const recentMessages = await this.getRecentMessagesForEngagements(
      activeEngagements.map((e) => e._id),
    );

    return {
      businessId: business?._id ?? null,
      businessStatus: business?.status ?? 'not_started',
      businessName: business?.businessName ?? null,
      activeEngagementsCount: activeEngagements.length,
      totalEngagementsCount: myEngagements.length,
      pendingRequestsCount,
      upcomingMeetingsCount,
      recentMessages,
    };
  }

  private async getRecentMessagesForEngagements(
    engagementIds: Types.ObjectId[],
  ) {
    if (!engagementIds.length) return [];
    return this.engagementMessages
      .find({ engagementId: { $in: engagementIds } })
      .populate('senderId', 'firstName lastName profilePicture')
      .sort({ createdAt: -1 })
      .limit(5)
      .lean();
  }
}
