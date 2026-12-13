import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { InjectModel } from '@nestjs/mongoose';
import { randomBytes } from 'node:crypto';
import { Model, Types } from 'mongoose';
import { DomainEvents } from '../../events/domain-events';
import type { DomainEventMap } from '../../events/domain-events';
import { fileUpload } from '../../helpers/fileUploder';
import {
  ApplicationForm,
  ApplicationFormDocument,
} from '../application/entities/application-form.entity';
import {
  ApplicationSubmission,
  ApplicationSubmissionDocument,
  SubmissionStatus,
} from '../application/entities/application-submission.entity';
import {
  Bookkeeper,
  BookkeeperDocument,
} from '../bookkeeper/entities/bookkeeper.entity';
import {
  Certificate,
  CertificateDocument,
} from '../certificate/entities/certificate.entity';
import { Course, CourseDocument } from '../course/entities/course.entity';
import { User, UserDocument } from '../user/entities/user.entity';
import { CreateTrackDto, UpdateTrackDto } from './dto/track.dto';
import {
  Track,
  TrackCompletion,
  TrackCompletionDocument,
  TrackDocument,
} from './entities/track.entity';
import { trackProgress } from './track-progress';

@Injectable()
export class TrackService {
  private readonly logger = new Logger(TrackService.name);

  constructor(
    @InjectModel(Track.name) private readonly tracks: Model<TrackDocument>,
    @InjectModel(TrackCompletion.name)
    private readonly completions: Model<TrackCompletionDocument>,
    @InjectModel(Course.name) private readonly courses: Model<CourseDocument>,
    @InjectModel(Certificate.name)
    private readonly certificates: Model<CertificateDocument>,
    @InjectModel(Bookkeeper.name)
    private readonly bookkeepers: Model<BookkeeperDocument>,
    @InjectModel(ApplicationSubmission.name)
    private readonly submissions: Model<ApplicationSubmissionDocument>,
    @InjectModel(ApplicationForm.name)
    private readonly forms: Model<ApplicationFormDocument>,
    @InjectModel(User.name) private readonly users: Model<UserDocument>,
    private readonly events: DomainEvents,
  ) {}

  // ── admin ────────────────────────────────────────────────────────────────

  private async assertCourses(ids: string[], publishing: boolean) {
    if (!ids.length) return;
    const found = await this.courses
      .find({ _id: { $in: ids } })
      .select('status')
      .lean();
    if (found.length !== ids.length)
      throw new BadRequestException('One or more courses do not exist');
    if (publishing && found.some((c) => c.status !== 'published'))
      throw new BadRequestException(
        'Only published courses can be part of a published track',
      );
  }

  private async assertCapstone(id?: string | null) {
    if (!id) return;
    if (!(await this.forms.exists({ _id: id })))
      throw new BadRequestException('Capstone assessment form not found');
  }

  async create(dto: CreateTrackDto, photo?: Express.Multer.File) {
    await this.assertCourses(dto.courseIds, dto.status === 'published');
    await this.assertCapstone(dto.capstoneFormId);
    const { photo: _unused, ...fields } = dto;
    void _unused;
    return this.tracks.create({
      ...fields,
      capstoneFormId: dto.capstoneFormId || undefined,
      ...(photo ? { photo: (await fileUpload.uploadToS3(photo)).url } : {}),
    });
  }

  async update(id: string, dto: UpdateTrackDto, photo?: Express.Multer.File) {
    const track = await this.find(id);
    const status = dto.status ?? track.status;
    const courseIds = dto.courseIds ?? track.courseIds.map(String);
    await this.assertCourses(courseIds, status === 'published');
    if (dto.capstoneFormId !== undefined)
      await this.assertCapstone(dto.capstoneFormId);
    const { photo: _unused, capstoneFormId, ...fields } = dto;
    void _unused;
    const set: Record<string, unknown> = { ...fields };
    if (photo) set.photo = (await fileUpload.uploadToS3(photo)).url;
    if (capstoneFormId) set.capstoneFormId = capstoneFormId;
    return this.tracks.findByIdAndUpdate(
      id,
      {
        $set: set,
        // null removes the capstone requirement.
        ...(capstoneFormId === null ? { $unset: { capstoneFormId: '' } } : {}),
      },
      { new: true, runValidators: true },
    );
  }

  async remove(id: string) {
    await this.find(id);
    // Completions keep their credential, so a deleted track can still be verified.
    await this.tracks.deleteOne({ _id: id });
    return { deleted: true };
  }

  listAll() {
    return this.tracks.find().sort({ createdAt: -1 }).limit(200);
  }

  async completionsFor(id: string) {
    await this.find(id);
    return this.completions
      .find({ trackId: id })
      .populate('userId', 'firstName lastName email')
      .sort({ completedAt: -1 })
      .limit(500);
  }

  private async find(id: string) {
    if (!Types.ObjectId.isValid(id))
      throw new BadRequestException('Invalid track ID');
    const track = await this.tracks.findById(id);
    if (!track) throw new NotFoundException('Track not found');
    return track;
  }

  // ── learners ─────────────────────────────────────────────────────────────

  /** Public catalogue for the website: published tracks with their course names. */
  async publicCatalog() {
    const tracks = await this.tracks
      .find({ status: 'published' })
      .populate('courseIds', 'name level')
      .select('name description photo courseIds')
      .sort({ createdAt: -1 })
      .lean();
    return tracks;
  }

  async listMine(userId: string) {
    const tracks = await this.tracks
      .find({ status: 'published' })
      .sort({ createdAt: -1 })
      .limit(100);
    return Promise.all(tracks.map((track) => this.summary(userId, track)));
  }

  async getMine(userId: string, id: string) {
    const track = await this.find(id);
    if (track.status !== 'published')
      throw new NotFoundException('Track not found');
    const summary = await this.summary(userId, track);
    const courses = await this.courses
      .find({ _id: { $in: track.courseIds } })
      .select('name description level price photo instructor')
      .lean();
    const byId = new Map(courses.map((c) => [String(c._id), c]));
    return {
      ...summary,
      courses: summary.progress.steps.map((step) => ({
        ...step,
        course: byId.get(step.courseId) ?? null,
      })),
    };
  }

  /** Progress for one learner; issues the track credential the first time it is complete. */
  private async summary(userId: string, track: TrackDocument) {
    const bookkeeper = await this.bookkeepers
      .findOne({ userId })
      .select('_id')
      .lean();
    const courseIds = track.courseIds.map(String);
    const [certs, approved] = await Promise.all([
      bookkeeper
        ? this.certificates
            .find({
              bookkeeperId: bookkeeper._id,
              courseId: { $in: courseIds },
            })
            .select('courseId expiresAt')
            .lean()
        : [],
      track.capstoneFormId
        ? this.submissions.exists({
            userId,
            formId: track.capstoneFormId,
            status: SubmissionStatus.APPROVED,
          })
        : null,
    ]);
    const progress = trackProgress(
      courseIds,
      new Map<string, Date | undefined>(
        certs.map((c): [string, Date | undefined] => [
          String(c.courseId),
          c.expiresAt ?? undefined,
        ]),
      ),
      { required: !!track.capstoneFormId, approved: !!approved },
      new Date(),
    );
    let completion = await this.completions
      .findOne({ userId, trackId: track._id })
      .lean();
    if (!completion && progress.complete)
      completion = await this.issue(userId, track);
    return {
      _id: track._id,
      name: track.name,
      description: track.description ?? null,
      photo: track.photo ?? null,
      capstoneFormId: track.capstoneFormId ?? null,
      progress,
      completed: !!completion,
      certificateID: completion?.certificateID ?? null,
      completedAt: completion?.completedAt ?? null,
    };
  }

  /** The unique index makes concurrent evaluations safe: the loser reads the winner's row. */
  private async issue(userId: string, track: TrackDocument) {
    try {
      const completion = await this.completions.create({
        userId,
        trackId: track._id,
        certificateID: `TBM-TRK-${new Date().getFullYear()}-${randomBytes(4).toString('hex').toUpperCase()}`,
        completedAt: new Date(),
      });
      this.events.emit('track.completed', {
        userId,
        trackId: String(track._id),
        trackName: track.name,
        certificateID: completion.certificateID,
      });
      return completion.toObject();
    } catch (error) {
      if ((error as { code?: number }).code === 11000)
        return this.completions.findOne({ userId, trackId: track._id }).lean();
      throw error;
    }
  }

  /**
   * Public verification of a track credential, shaped like a certificate
   * verification so the website's verify page can show either.
   */
  async verify(certificateID: string) {
    const completion = await this.completions
      .findOne({ certificateID: certificateID.trim().toUpperCase() })
      .lean();
    if (!completion) return { valid: false as const };
    const [track, user] = await Promise.all([
      this.tracks.findById(completion.trackId).select('name').lean(),
      this.users
        .findById(completion.userId)
        .select('firstName lastName')
        .lean(),
    ]);
    return {
      valid: true as const,
      kind: 'track' as const,
      certificateID: completion.certificateID,
      title: `${track?.name ?? 'Specialization'} — Specialization Track`,
      holderName: `${user?.firstName ?? ''} ${user?.lastName ?? ''}`.trim(),
      courseName: track?.name ?? null,
      instructor: null,
      issueDate: completion.completedAt,
      expiresAt: null,
      status: 'valid' as const,
    };
  }

  /** Finishing a course may finish a track: evaluate the learner's tracks that contain it. */
  @OnEvent('certificate.issued', { async: true })
  async onCertificateIssued(e: DomainEventMap['certificate.issued']) {
    try {
      const cert = await this.certificates
        .findById(e.certificateId)
        .select('courseId')
        .lean();
      if (!cert) return;
      const tracks = await this.tracks.find({
        status: 'published',
        courseIds: cert.courseId,
      });
      for (const track of tracks) await this.summary(e.userId, track);
    } catch (error) {
      this.logger.warn(`Track evaluation failed: ${String(error)}`);
    }
  }
}
