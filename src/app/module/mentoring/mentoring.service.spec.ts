import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { Types } from 'mongoose';
import { MentoringService } from './mentoring.service';

const userId = new Types.ObjectId().toString();
const otherId = new Types.ObjectId().toString();
const adminId = new Types.ObjectId().toString();
const future = (hours: number) => new Date(Date.now() + hours * 3_600_000);

type Doc = Record<string, unknown> & { save?: jest.Mock };

function build(
  opts: {
    session?: Doc | null;
    upcoming?: { startsAt: Date; durationMinutes: number }[];
    max?: number;
    cancelHours?: number;
    raceLost?: boolean;
  } = {},
) {
  const session =
    opts.session === null
      ? null
      : {
          _id: new Types.ObjectId(),
          mentorName: 'Dana',
          status: 'open',
          startsAt: future(72),
          durationMinutes: 45,
          ...opts.session,
        };
  if (session) session.save = jest.fn(() => Promise.resolve(session));
  const sessions = {
    findById: jest.fn(() => Promise.resolve(session)),
    find: jest.fn(() => ({
      select: () => ({ lean: () => Promise.resolve(opts.upcoming ?? []) }),
    })),
    findOneAndUpdate: jest.fn(
      (_f: unknown, update: { $set: Record<string, unknown> }) =>
        Promise.resolve(
          opts.raceLost
            ? null
            : { ...session, ...update.$set, startsAt: session?.startsAt },
        ),
    ),
    create: jest.fn((doc: Record<string, unknown>) =>
      Promise.resolve({ _id: new Types.ObjectId(), ...doc }),
    ),
    deleteOne: jest.fn(() => Promise.resolve({ deletedCount: 1 })),
  };
  const emit = jest.fn();
  const settings = {
    get: jest.fn((key: string) =>
      Promise.resolve(
        key === 'mentoringMaxUpcoming'
          ? (opts.max ?? 3)
          : (opts.cancelHours ?? 24),
      ),
    ),
  };
  const svc = new MentoringService(
    sessions as never,
    { emit } as never,
    settings as never,
  );
  return { svc, sessions, emit, session };
}

describe('publishing slots', () => {
  it('creates a slot with a normalised https link', async () => {
    const { svc, sessions } = build();
    await svc.create(
      {
        mentorName: ' Dana ',
        startsAt: future(48),
        meetingLink: ' https://meet.example.com/x ',
      },
      { id: adminId, role: 'admin' },
    );
    expect(sessions.create).toHaveBeenCalledWith(
      expect.objectContaining({
        mentorName: 'Dana',
        durationMinutes: 45,
        meetingLink: 'https://meet.example.com/x',
        createdBy: adminId,
      }),
    );
  });

  it('refuses a past start and a non-https link', async () => {
    const { svc } = build();
    await expect(
      svc.create(
        { mentorName: 'D', startsAt: new Date(Date.now() - 1000) },
        { id: adminId, role: 'admin' },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      svc.create(
        {
          mentorName: 'D',
          startsAt: future(48),
          meetingLink: 'http://insecure.example',
        },
        { id: adminId, role: 'admin' },
      ),
    ).rejects.toThrow('https://');
  });

  it('will not move a booked session or delete anything but open slots', async () => {
    const { svc, sessions } = build({ session: { status: 'booked' } });
    await expect(
      svc.update(String(new Types.ObjectId()), { startsAt: future(96) }),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      svc.update(String(new Types.ObjectId()), {
        meetingLink: 'https://x.example/y',
      }),
    ).resolves.toBeDefined();
    sessions.deleteOne.mockResolvedValueOnce({ deletedCount: 0 });
    await expect(
      svc.remove(String(new Types.ObjectId())),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});

describe('booking', () => {
  it('books an open slot atomically and announces it', async () => {
    const { svc, sessions, emit } = build();

    const booked = await svc.book(userId, String(new Types.ObjectId()));

    expect(sessions.findOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'open' }),
      { $set: expect.objectContaining({ status: 'booked', bookedBy: userId }) },
      { new: true },
    );
    expect(booked.status).toBe('booked');
    expect(emit).toHaveBeenCalledWith(
      'mentoring.booked',
      expect.objectContaining({ userId, mentorName: 'Dana' }),
    );
  });

  it('loses gracefully when someone else booked it first', async () => {
    const { svc, emit } = build({ raceLost: true });
    await expect(
      svc.book(userId, String(new Types.ObjectId())),
    ).rejects.toThrow('just taken');
    expect(emit).not.toHaveBeenCalled();
  });

  it('refuses taken, past and missing slots', async () => {
    await expect(
      build({ session: { status: 'booked' } }).svc.book(
        userId,
        String(new Types.ObjectId()),
      ),
    ).rejects.toThrow('no longer available');
    await expect(
      build({ session: { startsAt: new Date(Date.now() - 1000) } }).svc.book(
        userId,
        String(new Types.ObjectId()),
      ),
    ).rejects.toThrow('no longer available');
    await expect(
      build({ session: null }).svc.book(userId, String(new Types.ObjectId())),
    ).rejects.toThrow('not found');
  });

  it('enforces the upcoming-sessions limit from settings', async () => {
    const upcoming = [1, 2, 3].map((n) => ({
      startsAt: future(200 + n * 24),
      durationMinutes: 45,
    }));
    await expect(
      build({ upcoming, max: 3 }).svc.book(
        userId,
        String(new Types.ObjectId()),
      ),
    ).rejects.toThrow('at most 3');
    await expect(
      build({ upcoming, max: 4 }).svc.book(
        userId,
        String(new Types.ObjectId()),
      ),
    ).resolves.toBeDefined();
  });

  it('refuses a slot that overlaps one the learner already holds', async () => {
    const start = future(72);
    const { svc } = build({
      session: { startsAt: start },
      upcoming: [
        {
          startsAt: new Date(start.getTime() + 20 * 60_000),
          durationMinutes: 45,
        },
      ],
    });
    await expect(
      svc.book(userId, String(new Types.ObjectId())),
    ).rejects.toThrow('overlaps');
  });
});

describe('cancelling', () => {
  const mine = { status: 'booked', bookedBy: userId };

  it('gives the slot back when there is enough notice', async () => {
    const { svc, sessions, emit } = build({
      session: { ...mine, startsAt: future(72) },
    });

    await svc.cancelMine(
      { id: userId, role: 'bookkeeper' },
      String(new Types.ObjectId()),
    );

    expect(sessions.findOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'booked', bookedBy: userId }),
      { $set: { status: 'open' }, $unset: { bookedBy: '', bookedAt: '' } },
      { new: true },
    );
    expect(emit).toHaveBeenCalledWith(
      'mentoring.cancelled',
      expect.objectContaining({ byAdmin: false, userId }),
    );
  });

  it("refuses short notice and other learners' bookings", async () => {
    await expect(
      build({ session: { ...mine, startsAt: future(5) } }).svc.cancelMine(
        { id: userId, role: 'bookkeeper' },
        String(new Types.ObjectId()),
      ),
    ).rejects.toThrow('up to 24 hours');
    await expect(
      build({ session: { ...mine, startsAt: future(72) } }).svc.cancelMine(
        { id: otherId, role: 'bookkeeper' },
        String(new Types.ObjectId()),
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('an admin cancel notifies the booked learner and ignores the notice rule', async () => {
    const { svc, emit } = build({ session: { ...mine, startsAt: future(1) } });
    await svc.cancelByAdmin(String(new Types.ObjectId()), 'Mentor unavailable');
    expect(emit).toHaveBeenCalledWith(
      'mentoring.cancelled',
      expect.objectContaining({ byAdmin: true, userId }),
    );
  });

  it('an admin cancel of an open slot notifies nobody', async () => {
    const { svc, emit } = build({
      session: { status: 'open', startsAt: future(72) },
    });
    await svc.cancelByAdmin(String(new Types.ObjectId()));
    expect(emit).not.toHaveBeenCalled();
  });
});
