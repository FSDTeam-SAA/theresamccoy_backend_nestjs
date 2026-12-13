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
import { SettingsService } from '../settings/settings.service';
import {
  CreateMentoringSessionDto,
  UpdateMentoringSessionDto,
} from './dto/mentoring.dto';
import {
  MENTORING_STATUSES,
  MentoringSession,
  MentoringSessionDocument,
  type MentoringStatus,
} from './entities/mentoring-session.entity';
import { canCancel, normaliseMeetingLink, overlaps } from './mentoring-rules';

type Actor = { id: string; role: string };

@Injectable()
export class MentoringService {
  constructor(
    @InjectModel(MentoringSession.name)
    private readonly sessions: Model<MentoringSessionDocument>,
    private readonly events: DomainEvents,
    private readonly settings: SettingsService,
  ) {}

  private oid(id: string) {
    if (!Types.ObjectId.isValid(id))
      throw new BadRequestException('Invalid session ID');
    return new Types.ObjectId(id);
  }

  private link(raw?: string) {
    if (raw === undefined) return undefined;
    if (!raw.trim()) return '';
    const link = normaliseMeetingLink(raw);
    if (!link)
      throw new BadRequestException(
        'The meeting link must be an https:// address',
      );
    return link;
  }

  private async load(id: string) {
    const session = await this.sessions.findById(this.oid(id));
    if (!session) throw new NotFoundException('Session not found');
    return session;
  }

  // ── admin ────────────────────────────────────────────────────────────────

  async create(dto: CreateMentoringSessionDto, admin: Actor) {
    if (dto.startsAt.getTime() <= Date.now())
      throw new BadRequestException('A session must start in the future');
    return this.sessions.create({
      mentorName: dto.mentorName.trim(),
      startsAt: dto.startsAt,
      durationMinutes: dto.durationMinutes ?? 45,
      topic: dto.topic?.trim(),
      meetingLink: this.link(dto.meetingLink) || undefined,
      createdBy: admin.id,
    });
  }

  async update(id: string, dto: UpdateMentoringSessionDto) {
    const session = await this.load(id);
    if (!['open', 'booked'].includes(session.status))
      throw new ConflictException('This session can no longer be changed');
    const timeChange =
      dto.startsAt !== undefined || dto.durationMinutes !== undefined;
    if (timeChange && session.status !== 'open')
      throw new ConflictException(
        'A booked session cannot be moved: cancel it and publish a new slot',
      );
    if (dto.startsAt && dto.startsAt.getTime() <= Date.now())
      throw new BadRequestException('A session must start in the future');
    const link = this.link(dto.meetingLink);
    if (dto.mentorName !== undefined)
      session.mentorName = dto.mentorName.trim();
    if (dto.startsAt) session.startsAt = dto.startsAt;
    if (dto.durationMinutes) session.durationMinutes = dto.durationMinutes;
    if (dto.topic !== undefined) session.topic = dto.topic.trim();
    if (link !== undefined) session.meetingLink = link || undefined;
    return session.save();
  }

  async remove(id: string) {
    const result = await this.sessions.deleteOne({
      _id: this.oid(id),
      status: 'open',
    });
    if (!result.deletedCount)
      throw new ConflictException(
        'Only open slots can be deleted; cancel a booked session instead',
      );
    return { deleted: true };
  }

  /** Admin cancels a session; a booked learner is told. */
  async cancelByAdmin(id: string, notes?: string) {
    const session = await this.load(id);
    if (!['open', 'booked'].includes(session.status))
      throw new ConflictException('This session is already finished');
    const booked = session.bookedBy;
    session.status = 'cancelled';
    if (notes !== undefined) session.notes = notes;
    await session.save();
    if (booked) this.emitCancelled(session, String(booked), true);
    return session;
  }

  async complete(id: string, notes?: string) {
    const session = await this.sessions.findOneAndUpdate(
      { _id: this.oid(id), status: 'booked' },
      {
        $set: {
          status: 'completed',
          ...(notes !== undefined ? { notes } : {}),
        },
      },
      { new: true },
    );
    if (!session)
      throw new ConflictException('Only booked sessions can be completed');
    return session;
  }

  listAdmin(status?: string) {
    if (status && !(MENTORING_STATUSES as readonly string[]).includes(status))
      throw new BadRequestException('Invalid status');
    return this.sessions
      .find(status ? { status: status as MentoringStatus } : {})
      .populate('bookedBy', 'firstName lastName email')
      .sort({ startsAt: -1 })
      .limit(300);
  }

  // ── bookkeepers ──────────────────────────────────────────────────────────

  /** Future open slots. The meeting link stays hidden until the slot is booked. */
  listOpen() {
    return this.sessions
      .find({ status: 'open', startsAt: { $gt: new Date() } })
      .select('-meetingLink -notes -createdBy -remindersSent')
      .sort({ startsAt: 1 })
      .limit(100);
  }

  /** My bookings, with the meeting link. */
  mine(userId: string) {
    return this.sessions
      .find({ bookedBy: userId, status: { $in: ['booked', 'completed'] } })
      .select('-createdBy -remindersSent')
      .sort({ startsAt: -1 })
      .limit(100);
  }

  async book(userId: string, id: string) {
    const target = await this.load(id);
    const now = new Date();
    if (target.status !== 'open' || target.startsAt <= now)
      throw new ConflictException('This slot is no longer available');

    const upcoming = await this.sessions
      .find({ bookedBy: userId, status: 'booked', startsAt: { $gt: now } })
      .select('startsAt durationMinutes')
      .lean();
    const max = await this.settings.get('mentoringMaxUpcoming');
    if (upcoming.length >= max)
      throw new ConflictException(
        `You can hold at most ${max} upcoming mentoring sessions`,
      );
    if (upcoming.some((s) => overlaps(s, target)))
      throw new ConflictException(
        'This overlaps another session you have booked',
      );

    // Atomic: only one learner can win an open slot.
    const booked = await this.sessions.findOneAndUpdate(
      { _id: target._id, status: 'open', startsAt: { $gt: now } },
      { $set: { status: 'booked', bookedBy: userId, bookedAt: now } },
      { new: true },
    );
    if (!booked) throw new ConflictException('This slot was just taken');
    this.events.emit('mentoring.booked', {
      sessionId: String(booked._id),
      userId,
      mentorName: booked.mentorName,
      startsAt: booked.startsAt.toISOString(),
    });
    return booked;
  }

  /** The learner gives the slot back, early enough that someone else can use it. */
  async cancelMine(actor: Actor, id: string) {
    const session = await this.load(id);
    if (session.status !== 'booked' || String(session.bookedBy) !== actor.id)
      throw new ForbiddenException();
    const hours = await this.settings.get('mentoringCancelHours');
    if (!canCancel(session.startsAt, new Date(), hours))
      throw new ConflictException(
        `Sessions can be cancelled up to ${hours} hours before they start`,
      );
    const released = await this.sessions.findOneAndUpdate(
      { _id: session._id, status: 'booked', bookedBy: actor.id },
      { $set: { status: 'open' }, $unset: { bookedBy: '', bookedAt: '' } },
      { new: true },
    );
    if (!released)
      throw new ConflictException('This session changed; refresh and retry');
    this.emitCancelled(released, actor.id, false);
    return released;
  }

  private emitCancelled(
    session: MentoringSessionDocument,
    userId: string,
    byAdmin: boolean,
  ) {
    this.events.emit('mentoring.cancelled', {
      sessionId: String(session._id),
      userId,
      byAdmin,
      mentorName: session.mentorName,
      startsAt: session.startsAt.toISOString(),
    });
  }
}
