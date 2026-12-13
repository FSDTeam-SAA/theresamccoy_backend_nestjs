import { BadRequestException } from '@nestjs/common';
import { Types } from 'mongoose';
import { TrackService } from './track.service';

const userId = new Types.ObjectId().toString();
const bookkeeperId = new Types.ObjectId();
const courseA = new Types.ObjectId();
const courseB = new Types.ObjectId();
const formId = new Types.ObjectId();

function build(
  opts: {
    certs?: Record<string, unknown>[];
    approved?: boolean;
    capstone?: boolean;
    existing?: Record<string, unknown> | null;
    duplicateOnCreate?: boolean;
    courses?: { _id: Types.ObjectId; status: string }[];
  } = {},
) {
  const track = {
    _id: new Types.ObjectId(),
    name: 'AR Specialist',
    status: 'published',
    courseIds: [courseA, courseB],
    capstoneFormId: opts.capstone ? formId : undefined,
  };
  const created: Record<string, unknown>[] = [];
  const completions = {
    findOne: jest.fn(() => ({
      lean: () => Promise.resolve(opts.existing ?? null),
    })),
    create: jest.fn((doc: Record<string, unknown>) => {
      if (opts.duplicateOnCreate)
        return Promise.reject(
          Object.assign(new Error('duplicate key'), { code: 11000 }),
        );
      created.push(doc);
      return Promise.resolve({ ...doc, toObject: () => doc });
    }),
  };
  const tracks = {
    findById: jest.fn(() => Promise.resolve(track)),
    find: jest.fn(() => ({
      sort: () => ({ limit: () => Promise.resolve([track]) }),
    })),
  };
  const certificates = {
    find: jest.fn(() => ({
      select: () => ({ lean: () => Promise.resolve(opts.certs ?? []) }),
    })),
  };
  const bookkeepers = {
    findOne: jest.fn(() => ({
      select: () => ({ lean: () => Promise.resolve({ _id: bookkeeperId }) }),
    })),
  };
  const submissions = {
    exists: jest.fn(() => Promise.resolve(opts.approved ? { _id: 1 } : null)),
  };
  const courses = {
    find: jest.fn(() => ({
      select: () => ({
        lean: () =>
          Promise.resolve(
            opts.courses ?? [
              { _id: courseA, status: 'published' },
              { _id: courseB, status: 'published' },
            ],
          ),
      }),
    })),
  };
  const forms = { exists: jest.fn(() => Promise.resolve({ _id: formId })) };
  const emit = jest.fn();
  const svc = new TrackService(
    tracks as never,
    completions as never,
    courses as never,
    certificates as never,
    bookkeepers as never,
    submissions as never,
    forms as never,
    {} as never,
    { emit } as never,
  );
  return { svc, track, created, emit, completions };
}

const cert = (courseId: Types.ObjectId, expiresAt?: Date) => ({
  courseId,
  expiresAt,
});

describe('track progress and completion', () => {
  it('shows partial progress without issuing a credential', async () => {
    const { svc, created, emit } = build({ certs: [cert(courseA)] });

    const [summary] = await svc.listMine(userId);

    expect(summary.progress).toMatchObject({
      completedCourses: 1,
      totalCourses: 2,
      percentage: 50,
      complete: false,
    });
    expect(summary.completed).toBe(false);
    expect(created).toHaveLength(0);
    expect(emit).not.toHaveBeenCalled();
  });

  it('issues one credential the first time every course is done, and announces it', async () => {
    const { svc, created, emit, track } = build({
      certs: [cert(courseA), cert(courseB)],
    });

    const [summary] = await svc.listMine(userId);

    expect(created).toHaveLength(1);
    expect(created[0].certificateID).toMatch(/^TBM-TRK-\d{4}-[0-9A-F]{8}$/);
    expect(summary.completed).toBe(true);
    expect(emit).toHaveBeenCalledWith(
      'track.completed',
      expect.objectContaining({
        userId,
        trackId: String(track._id),
        trackName: 'AR Specialist',
      }),
    );
  });

  it('does not re-issue when the learner already has the credential', async () => {
    const { svc, created } = build({
      certs: [cert(courseA), cert(courseB)],
      existing: {
        certificateID: 'TBM-TRK-2026-AAAA1111',
        completedAt: new Date(),
      },
    });
    const [summary] = await svc.listMine(userId);
    expect(created).toHaveLength(0);
    expect(summary.certificateID).toBe('TBM-TRK-2026-AAAA1111');
  });

  it('waits for the capstone assessment to be approved', async () => {
    const waiting = build({
      certs: [cert(courseA), cert(courseB)],
      capstone: true,
    });
    expect((await waiting.svc.listMine(userId))[0].completed).toBe(false);
    expect(waiting.created).toHaveLength(0);

    const approved = build({
      certs: [cert(courseA), cert(courseB)],
      capstone: true,
      approved: true,
    });
    expect((await approved.svc.listMine(userId))[0].completed).toBe(true);
  });

  it('ignores an expired course certificate', async () => {
    const { svc, created } = build({
      certs: [cert(courseA), cert(courseB, new Date(Date.now() - 86_400_000))],
    });
    await svc.listMine(userId);
    expect(created).toHaveLength(0);
  });

  it('survives two simultaneous evaluations (duplicate key) by returning the existing row', async () => {
    const { svc, completions } = build({
      certs: [cert(courseA), cert(courseB)],
      duplicateOnCreate: true,
    });
    completions.findOne
      .mockReturnValueOnce({ lean: () => Promise.resolve(null) })
      .mockReturnValueOnce({
        lean: () =>
          Promise.resolve({
            certificateID: 'TBM-TRK-2026-WINNER11',
            completedAt: new Date(),
          }),
      });

    const [summary] = await svc.listMine(userId);

    expect(summary.certificateID).toBe('TBM-TRK-2026-WINNER11');
  });
});

describe('track administration', () => {
  it('refuses a published track containing an unpublished or missing course', async () => {
    const draft = build({
      courses: [
        { _id: courseA, status: 'published' },
        { _id: courseB, status: 'draft' },
      ],
    });
    await expect(
      draft.svc.create({
        name: 'X',
        courseIds: [String(courseA), String(courseB)],
        status: 'published',
      }),
    ).rejects.toThrow('Only published courses');

    const missing = build({ courses: [{ _id: courseA, status: 'published' }] });
    await expect(
      missing.svc.create({
        name: 'X',
        courseIds: [String(courseA), String(courseB)],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
