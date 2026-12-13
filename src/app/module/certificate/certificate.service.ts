import {
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
} from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { randomBytes } from 'crypto';
import PDFDocument from 'pdfkit';
import { DomainEvents } from '../../events/domain-events';
import type { DomainEventMap } from '../../events/domain-events';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import buildWhereConditions from 'src/app/helpers/buildWhereConditions';
import { fileUpload } from 'src/app/helpers/fileUploder';
import paginationHelper, { IOptions } from 'src/app/helpers/pagenation';
import { IFilterParams } from 'src/app/helpers/pick';
import {
  Bookkeeper,
  BookkeeperDocument,
} from '../bookkeeper/entities/bookkeeper.entity';
import {
  Course,
  CourseDocument,
  CourseProgress,
  CourseProgressDocument,
  CourseEnrollment,
  CourseEnrollmentDocument,
  QuizAttempt,
} from '../course/entities/course.entity';
import {
  RENEWAL_WINDOW_DAYS,
  canRenew,
  certificateStatus,
  expiryFor,
} from './certificate-validity';
import { CreateCertificateDto } from './dto/create-certificate.dto';
import { UpdateCertificateDto } from './dto/update-certificate.dto';
import {
  Certificate,
  CertificateDocument,
} from './entities/certificate.entity';

@Injectable()
export class CertificateService {
  constructor(
    @InjectModel(Certificate.name)
    private readonly certificateModel: Model<CertificateDocument>,
    @InjectModel(Bookkeeper.name)
    private readonly bookkeeperModel: Model<BookkeeperDocument>,
    @InjectModel(Course.name)
    private readonly courseModel: Model<CourseDocument>,
    @InjectModel(CourseProgress.name)
    private readonly progressModel: Model<CourseProgressDocument>,
    @InjectModel(CourseEnrollment.name)
    private readonly enrollmentModel: Model<CourseEnrollmentDocument>,
    @InjectModel(QuizAttempt.name)
    private readonly attemptModel: Model<QuizAttempt>,
    private readonly events: DomainEvents,
  ) {}

  private readonly logger = new Logger(CertificateService.name);

  async createCertificate(
    createCertificateDto: CreateCertificateDto,
    file?: Express.Multer.File,
  ) {
    const { bookkeeperId, courseId } = createCertificateDto;
    const [bookkeeper, course, existingCertificate] = await Promise.all([
      this.bookkeeperModel.findById(bookkeeperId),
      this.courseModel.findById(courseId),
      this.certificateModel.findOne({
        $or: [
          ...(createCertificateDto.certificateID
            ? [{ certificateID: createCertificateDto.certificateID }]
            : []),
          { bookkeeperId, courseId },
        ],
      }),
    ]);
    if (!bookkeeper) {
      throw new HttpException('Bookkeeper not found', HttpStatus.NOT_FOUND);
    }
    if (!course) {
      throw new HttpException('Course not found', HttpStatus.NOT_FOUND);
    }
    if (existingCertificate) {
      throw new HttpException(
        'A certificate already exists with this ID or for this bookkeeper and course',
        HttpStatus.CONFLICT,
      );
    }
    const enrollment = await this.enrollmentModel.findOne({
      userId: bookkeeper.userId,
      courseId: course._id,
    });
    if (!enrollment) {
      throw new HttpException(
        'Bookkeeper is not enrolled in this course',
        HttpStatus.BAD_REQUEST,
      );
    }
    const progress = await this.progressModel.findOne({
      userId: bookkeeper.userId,
      courseId: course._id,
    });
    if (!this.isCourseComplete(course, progress)) {
      throw new HttpException(
        'Certificate can only be issued after the bookkeeper completes the course',
        HttpStatus.BAD_REQUEST,
      );
    }
    const certificateData = { ...createCertificateDto };
    if (file) {
      const certificateUrl = await fileUpload.uploadToS3(file);
      certificateData.certificateUrl = certificateUrl.url;
    }
    // Admins can leave these blank: the server fills sensible defaults.
    const certificate = await this.certificateModel.create({
      ...certificateData,
      title:
        certificateData.title ?? `${course.name} — Certificate of Completion`,
      issueDate: certificateData.issueDate ?? new Date(),
      certificateID: certificateData.certificateID ?? this.newCertificateId(),
      bookkeeperId: bookkeeper._id,
      courseId: course._id,
    });
    return certificate;
  }

  async getAllCertificates(
    params: IFilterParams,
    options: IOptions,
    requester: { id: string; role: string },
  ) {
    const { limit, page, skip, sortBy, sortOrder } = paginationHelper(options);
    const whenCondition = buildWhereConditions(params, ['title']);
    if (requester.role === 'bookkeeper') {
      const bookkeeper = await this.bookkeeperModel.findOne({
        userId: requester.id,
      });
      if (!bookkeeper) {
        throw new HttpException('Bookkeeper not found', HttpStatus.NOT_FOUND);
      }
      Object.assign(whenCondition, { bookkeeperId: bookkeeper._id });
      const [result, total] = await Promise.all([
        this.certificateModel
          .find(whenCondition)
          .skip(skip)
          .limit(limit)
          .sort({ [sortBy]: sortOrder })
          .populate('bookkeeperId', 'firstName lastName email')
          .populate('courseId', 'name instructor')
          .lean(),
        this.certificateModel.countDocuments(whenCondition),
      ]);
      return {
        data: result.map((certificate) => ({
          ...certificate,
          status: 'Given',
        })),
        meta: { total, page, limit },
      };
    }

    return this.getAdminCertificateList(params, page, limit, skip);
  }

  private async getAdminCertificateList(
    params: IFilterParams,
    page: number,
    limit: number,
    skip: number,
  ) {
    const enrollmentList = await this.enrollmentModel
      .find()
      .populate('courseId')
      .sort({ createdAt: -1 })
      .lean();
    const userIds = enrollmentList.map((enrollment) => enrollment.userId);
    const bookkeepers = await this.bookkeeperModel
      .find({ userId: { $in: userIds } })
      .lean();
    const bookkeeperByUserId = new Map(
      bookkeepers.map((bookkeeper) => [
        bookkeeper.userId.toString(),
        bookkeeper,
      ]),
    );
    const certificates = await this.certificateModel.find().lean();
    const certificateByPair = new Map(
      certificates.map((certificate) => [
        `${certificate.bookkeeperId.toString()}:${certificate.courseId.toString()}`,
        certificate,
      ]),
    );
    const searchTerm = String(params.searchTerm ?? params.title ?? '')
      .trim()
      .toLowerCase();
    const rows = await Promise.all(
      enrollmentList.map(async (enrollment) => {
        const bookkeeper = bookkeeperByUserId.get(enrollment.userId.toString());
        const course = enrollment.courseId as unknown as CourseDocument;
        if (!bookkeeper || !course?._id) return null;
        const progress = await this.progressModel.findOne({
          userId: enrollment.userId,
          courseId: course._id,
        });
        const certificate = certificateByPair.get(
          `${bookkeeper._id.toString()}:${course._id.toString()}`,
        );
        const isComplete = this.isCourseComplete(course, progress);
        return {
          _id: certificate?._id ?? enrollment._id,
          enrollmentId: enrollment._id,
          bookkeeperId: {
            _id: bookkeeper._id,
            firstName: bookkeeper.firstName,
            lastName: bookkeeper.lastName,
            email: bookkeeper.email,
          },
          courseId: {
            _id: course._id,
            name: course.name,
            instructor: course.instructor,
          },
          completionDate: isComplete
            ? (progress as unknown as { updatedAt?: Date } | null)?.updatedAt
            : null,
          certificateID: certificate?.certificateID ?? null,
          certificateUrl: certificate?.certificateUrl ?? null,
          title: certificate?.title ?? null,
          issueDate: certificate?.issueDate ?? null,
          status: certificate ? 'Given' : isComplete ? 'Pending' : 'Not Given',
        };
      }),
    );
    const filteredRows = rows
      .filter((row): row is NonNullable<typeof row> => row !== null)
      .filter((row) => {
        if (!searchTerm) return true;
        const bookkeeperName =
          `${row.bookkeeperId.firstName} ${row.bookkeeperId.lastName}`.toLowerCase();
        return (
          bookkeeperName.includes(searchTerm) ||
          row.courseId.name.toLowerCase().includes(searchTerm) ||
          (row.certificateID ?? '').toLowerCase().includes(searchTerm)
        );
      });
    return {
      data: filteredRows.slice(skip, skip + limit),
      meta: {
        total: filteredRows.length,
        page,
        limit,
      },
    };
  }

  async getCertificateById(
    id: string,
    requester: { id: string; role: string },
  ) {
    const query: Record<string, unknown> = { _id: id };
    if (requester.role === 'bookkeeper') {
      const bookkeeper = await this.bookkeeperModel.findOne({
        userId: requester.id,
      });
      if (!bookkeeper) {
        throw new HttpException('Bookkeeper not found', HttpStatus.NOT_FOUND);
      }
      query.bookkeeperId = bookkeeper._id;
    }
    const certificate = await this.certificateModel
      .findOne(query)
      .populate('bookkeeperId', 'firstName lastName email')
      .populate('courseId', 'name instructor');
    if (!certificate) {
      throw new HttpException('Certificate not found', HttpStatus.NOT_FOUND);
    }
    return certificate;
  }

  async updateCertificate(
    id: string,
    updateCertificateDto: UpdateCertificateDto,
    file?: Express.Multer.File,
  ) {
    const certificate = await this.certificateModel.findById(id);
    if (!certificate) {
      throw new HttpException('Certificate not found', HttpStatus.NOT_FOUND);
    }
    if (file) {
      const certificateurl = await fileUpload.uploadToS3(file);
      updateCertificateDto.certificateUrl = certificateurl.url;
    }
    const result = await this.certificateModel.findByIdAndUpdate(
      id,
      updateCertificateDto,
      { new: true },
    );
    return result;
  }

  async deleteCertificate(id: string) {
    const certificate = await this.certificateModel.findById(id);
    if (!certificate) {
      throw new HttpException('Certificate not found', HttpStatus.NOT_FOUND);
    }
    const result = await this.certificateModel.findByIdAndDelete(id);
    return result;
  }

  /** Certificates are issued automatically the moment a course is 100% done. */
  @OnEvent('course.completed', { async: true })
  async onCourseCompleted(e: DomainEventMap['course.completed']) {
    try {
      const bookkeeper = await this.bookkeeperModel.findOne({
        userId: e.userId,
      });
      if (!bookkeeper) return;
      const now = new Date();
      const existing = await this.certificateModel.findOne({
        bookkeeperId: bookkeeper._id,
        courseId: e.courseId,
      });
      if (existing) {
        // Finishing the course again renews an expiring or expired certificate.
        if (!canRenew(existing.expiresAt, now)) return;
        const expiresAt = expiryFor(now, e.validityMonths);
        await this.certificateModel.updateOne(
          { _id: existing._id },
          {
            $set: { renewedAt: now, remindersSent: [] },
            ...(expiresAt ? { expiresAt } : { $unset: { expiresAt: '' } }),
          },
        );
        this.events.emit('certificate.issued', {
          userId: e.userId,
          certificateId: String(existing._id),
          courseName: e.courseName,
        });
        return;
      }
      const certificate = await this.certificateModel.create({
        bookkeeperId: bookkeeper._id,
        courseId: e.courseId,
        title: `${e.courseName} — Certificate of Completion`,
        issueDate: now,
        certificateID: this.newCertificateId(),
        ...(expiryFor(now, e.validityMonths)
          ? { expiresAt: expiryFor(now, e.validityMonths) }
          : {}),
      });
      this.events.emit('certificate.issued', {
        userId: e.userId,
        certificateId: String(certificate._id),
        courseName: e.courseName,
      });
    } catch (error) {
      // A duplicate from a concurrent completion is fine; anything else is logged.
      this.logger.warn(`Auto-issuing a certificate failed: ${String(error)}`);
    }
  }

  private newCertificateId() {
    return `TBM-${new Date().getFullYear()}-${randomBytes(4).toString('hex').toUpperCase()}`;
  }

  /** Public verification: confirms a certificate is genuine without exposing contact details. */
  async verify(certificateID: string) {
    const certificate = await this.certificateModel
      .findOne({ certificateID: certificateID.trim().toUpperCase() })
      .populate('bookkeeperId', 'firstName lastName')
      .populate('courseId', 'name instructor')
      .lean();
    if (!certificate) return { valid: false as const };
    const holder = certificate.bookkeeperId as unknown as {
      firstName?: string;
      lastName?: string;
    };
    const course = certificate.courseId as unknown as {
      name?: string;
      instructor?: string;
    };
    return {
      valid: true as const,
      certificateID: certificate.certificateID,
      title: certificate.title,
      holderName: `${holder?.firstName ?? ''} ${holder?.lastName ?? ''}`.trim(),
      courseName: course?.name ?? null,
      instructor: course?.instructor ?? null,
      issueDate: certificate.issueDate,
      expiresAt: certificate.expiresAt ?? null,
      // "valid" means genuine; "status" says whether it is still in date.
      status: certificateStatus(certificate.expiresAt, new Date()),
    };
  }

  /**
   * Starts a renewal: once the renewal window is open (or the certificate has
   * expired) the learner's progress and quiz attempts for the course are reset
   * so they can complete it again, which renews the certificate.
   */
  async startRenewal(id: string, requester: { id: string; role: string }) {
    const certificate = await this.getCertificateById(id, requester);
    if (requester.role !== 'bookkeeper') throw new ForbiddenException();
    if (!canRenew(certificate.expiresAt, new Date()))
      throw new ConflictException(
        `Renewal opens ${RENEWAL_WINDOW_DAYS} days before the certificate expires`,
      );
    const courseId = (
      certificate.courseId as unknown as { _id: Types.ObjectId }
    )._id;
    await Promise.all([
      this.progressModel.updateOne(
        { userId: requester.id, courseId },
        { $set: { completedLessonIds: [] }, $unset: { currentLessonId: '' } },
      ),
      this.attemptModel.deleteMany({ userId: requester.id, courseId }),
      // Renewal needs the course to be open to the learner.
      this.enrollmentModel.updateOne(
        { userId: requester.id, courseId },
        { $setOnInsert: { userId: requester.id, courseId } },
        { upsert: true },
      ),
    ]);
    return { courseId: String(courseId) };
  }

  /** Renders the certificate PDF on demand (no storage needed). */
  async renderPdf(id: string, requester: { id: string; role: string }) {
    const cert = (await this.getCertificateById(id, requester)).toObject() as {
      title: string;
      certificateID: string;
      issueDate: Date;
      bookkeeperId: { firstName?: string; lastName?: string };
      courseId: { name?: string; instructor?: string };
    };
    const doc = new PDFDocument({
      size: 'A4',
      layout: 'landscape',
      margin: 60,
    });
    const holder =
      `${cert.bookkeeperId?.firstName ?? ''} ${cert.bookkeeperId?.lastName ?? ''}`.trim();
    const w = doc.page.width;
    doc
      .rect(30, 30, w - 60, doc.page.height - 60)
      .lineWidth(3)
      .stroke('#0f4c4c');
    doc
      .fillColor('#0f4c4c')
      .fontSize(34)
      .text('Certificate of Completion', 0, 110, { align: 'center' });
    doc
      .fillColor('#444')
      .fontSize(16)
      .text('This certifies that', 0, 180, { align: 'center' });
    doc
      .fillColor('#111')
      .fontSize(30)
      .text(holder || 'Bookkeeper', 0, 210, { align: 'center' });
    doc
      .fillColor('#444')
      .fontSize(16)
      .text('has successfully completed', 0, 265, { align: 'center' });
    doc
      .fillColor('#0f4c4c')
      .fontSize(24)
      .text(cert.courseId?.name ?? cert.title, 0, 295, { align: 'center' });
    doc
      .fillColor('#444')
      .fontSize(13)
      .text(
        `Issued ${new Date(cert.issueDate).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })}`,
        0,
        370,
        { align: 'center' },
      )
      .text(`Certificate ID: ${cert.certificateID}`, 0, 392, {
        align: 'center',
      });
    if (cert.courseId?.instructor) {
      doc.text(`Instructor: ${cert.courseId.instructor}`, 0, 414, {
        align: 'center',
      });
    }
    doc
      .fontSize(10)
      .fillColor('#777')
      .text(
        'The Bookkeepers Marketplace — verify this certificate with its ID on our website.',
        0,
        doc.page.height - 80,
        { align: 'center' },
      );
    return { doc, certificateID: cert.certificateID };
  }

  /** Badges are derived from earned certificates, so they can never drift out of sync. */
  async myBadges(userId: string) {
    const bookkeeper = await this.bookkeeperModel.findOne({ userId });
    if (!bookkeeper) return [];
    const certs = await this.certificateModel
      .find({ bookkeeperId: bookkeeper._id })
      .populate('courseId', 'name')
      .sort({ issueDate: 1 })
      .lean();
    const badges = certs.map((c) => ({
      key: `course-${String(c.courseId && (c.courseId as { _id?: unknown })._id)}`,
      name: `${(c.courseId as { name?: string })?.name ?? 'Course'} Graduate`,
      kind: 'course' as const,
      earnedAt: c.issueDate,
    }));
    const milestone = (count: number, key: string, name: string) =>
      certs.length >= count &&
      badges.push({
        key,
        name,
        kind: 'milestone' as never,
        earnedAt: certs[count - 1].issueDate,
      });
    milestone(1, 'first-certificate', 'First Certificate');
    milestone(3, 'three-certificates', 'Dedicated Learner');
    milestone(5, 'five-certificates', 'Master Learner');
    return badges;
  }

  private isCourseComplete(
    course: CourseDocument,
    progress: CourseProgressDocument | null,
  ) {
    const lessonIds = course.modules.flatMap((module) =>
      module.lessons.map((lesson) => lesson._id.toString()),
    );
    const completedIds = (progress?.completedLessonIds ?? []).map((id) =>
      id.toString(),
    );
    return (
      lessonIds.length > 0 &&
      lessonIds.every((lessonId) => completedIds.includes(lessonId))
    );
  }
}
