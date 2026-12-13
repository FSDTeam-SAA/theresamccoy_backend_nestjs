import { CertificateService } from './certificate.service';

const make = (
  over: {
    existing?: boolean | { _id: string; expiresAt?: Date };
    bookkeeper?: object | null;
  } = {},
) => {
  const created: Record<string, unknown>[] = [];
  const existing =
    over.existing === true ? { _id: 'x' } : over.existing || null;
  const certificateModel = {
    updateOne: jest.fn().mockResolvedValue({}),
    create: jest.fn((doc: Record<string, unknown>) => {
      created.push(doc);
      return Promise.resolve({ _id: 'cert1', ...doc });
    }),
    findOne: jest.fn().mockResolvedValue(existing),
    find: jest.fn(),
  };
  const bookkeeperModel = {
    findOne: jest
      .fn()
      .mockResolvedValue(
        over.bookkeeper === undefined ? { _id: 'b1' } : over.bookkeeper,
      ),
  };
  const events = { emit: jest.fn() };
  const svc = new CertificateService(
    certificateModel as never,
    bookkeeperModel as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    events as never,
  );
  return { svc, certificateModel, events, created };
};

describe('automatic certificates', () => {
  const event = { userId: 'u1', courseId: 'c1', courseName: 'Payroll' };

  it('issues a certificate with a TBM id and announces it', async () => {
    const { svc, created, events } = make();
    await svc.onCourseCompleted(event);
    expect(created).toHaveLength(1);
    expect(created[0].certificateID).toMatch(/^TBM-\d{4}-[0-9A-F]{8}$/);
    expect(events.emit).toHaveBeenCalledWith(
      'certificate.issued',
      expect.objectContaining({ userId: 'u1', courseName: 'Payroll' }),
    );
  });

  it('is idempotent: no second certificate for the same course', async () => {
    const { svc, created, events } = make({ existing: true });
    await svc.onCourseCompleted(event);
    expect(created).toHaveLength(0);
    expect(events.emit).not.toHaveBeenCalled();
  });

  it('sets an expiry when the course has a validity period', async () => {
    const { svc, created } = make();
    await svc.onCourseCompleted({ ...event, validityMonths: 24 });
    const expiresAt = created[0].expiresAt as Date;
    const years = (expiresAt.getTime() - Date.now()) / (365.25 * 86_400_000);
    expect(years).toBeGreaterThan(1.99);
    expect(years).toBeLessThan(2.01);
  });

  it('never expires without a validity period', async () => {
    const { svc, created } = make();
    await svc.onCourseCompleted(event);
    expect(created[0]).not.toHaveProperty('expiresAt');
  });

  it('renews an expired certificate when the course is completed again', async () => {
    const { svc, certificateModel, created, events } = make({
      existing: { _id: 'old', expiresAt: new Date(Date.now() - 86_400_000) },
    });
    await svc.onCourseCompleted({ ...event, validityMonths: 12 });
    expect(created).toHaveLength(0);
    const [filter, update] = certificateModel.updateOne.mock.calls[0] as [
      { _id: string },
      { $set: { renewedAt: Date; remindersSent: string[] }; expiresAt: Date },
    ];
    expect(filter).toEqual({ _id: 'old' });
    expect(update.$set.remindersSent).toEqual([]);
    expect(update.expiresAt.getTime()).toBeGreaterThan(Date.now());
    expect(events.emit).toHaveBeenCalledWith(
      'certificate.issued',
      expect.objectContaining({ certificateId: 'old' }),
    );
  });

  it('does not renew a certificate that is still comfortably valid', async () => {
    const { svc, certificateModel, events } = make({
      existing: {
        _id: 'old',
        expiresAt: new Date(Date.now() + 200 * 86_400_000),
      },
    });
    await svc.onCourseCompleted({ ...event, validityMonths: 12 });
    expect(certificateModel.updateOne).not.toHaveBeenCalled();
    expect(events.emit).not.toHaveBeenCalled();
  });

  it('ignores users without a bookkeeper profile', async () => {
    const { svc, created } = make({ bookkeeper: null });
    await svc.onCourseCompleted(event);
    expect(created).toHaveLength(0);
  });
});

describe('verification and badges', () => {
  it('verify returns only public fields, or valid:false', async () => {
    const { svc, certificateModel } = make();
    const chain = (value: unknown) => {
      const q: Record<string, unknown> = {};
      q.populate = () => q;
      q.lean = () => Promise.resolve(value);
      return q;
    };
    certificateModel.findOne.mockReturnValueOnce(chain(null));
    expect(await svc.verify('nope')).toEqual({ valid: false });

    certificateModel.findOne.mockReturnValueOnce(
      chain({
        certificateID: 'TBM-2026-AAAA1111',
        title: 'T',
        issueDate: new Date('2026-01-01'),
        bookkeeperId: {
          firstName: 'Ada',
          lastName: 'L',
          email: 'secret@x.com',
        },
        courseId: { name: 'Payroll', instructor: 'Sam' },
      }),
    );
    const result = await svc.verify('tbm-2026-aaaa1111');
    expect(result).toMatchObject({
      valid: true,
      holderName: 'Ada L',
      courseName: 'Payroll',
      status: 'valid',
      expiresAt: null,
    });
    expect(JSON.stringify(result)).not.toContain('secret@x.com');
    expect(certificateModel.findOne).toHaveBeenLastCalledWith({
      certificateID: 'TBM-2026-AAAA1111',
    });
  });

  it('verify reports an expired certificate as genuine but out of date', async () => {
    const { svc, certificateModel } = make();
    certificateModel.findOne.mockReturnValueOnce({
      populate: () => ({
        populate: () => ({
          lean: () =>
            Promise.resolve({
              certificateID: 'TBM-2024-AAAA1111',
              title: 'T',
              issueDate: new Date('2024-01-01'),
              expiresAt: new Date('2025-01-01'),
              bookkeeperId: { firstName: 'Ada', lastName: 'L' },
              courseId: { name: 'Payroll' },
            }),
        }),
      }),
    });
    expect(await svc.verify('TBM-2024-AAAA1111')).toMatchObject({
      valid: true,
      status: 'expired',
    });
  });

  it('derives course and milestone badges from certificates', async () => {
    const { svc, certificateModel } = make();
    const certs = [1, 2, 3].map((n) => ({
      courseId: { _id: `c${n}`, name: `Course ${n}` },
      issueDate: new Date(2026, 0, n),
    }));
    certificateModel.find.mockReturnValue({
      populate: () => ({
        sort: () => ({ lean: () => Promise.resolve(certs) }),
      }),
    });
    const badges = await svc.myBadges('u1');
    expect(badges.map((b) => b.name)).toEqual([
      'Course 1 Graduate',
      'Course 2 Graduate',
      'Course 3 Graduate',
      'First Certificate',
      'Dedicated Learner',
    ]);
  });
});
