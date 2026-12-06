import { Injectable } from '@nestjs/common';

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

    return {
      totalUser,
      activeUser,
      suspended,
      totalEarning: totalEarning[0]?.total || 0,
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

    const result = await this.paymentModel.aggregate([
      {
        $match: {
          status: 'completed',
          createdAt: {
            $gte: new Date(`${targetYear}-01-01`),
            $lte: new Date(`${targetYear}-12-31T23:59:59`),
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
      return { month: label, totalRevenue };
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
