import { CertificateService } from './certificate.service';

const make = (
  over: { existing?: boolean; bookkeeper?: object | null } = {},
) => {
  const created: Record<string, unknown>[] = [];
  const certificateModel = {
    exists: jest.fn().mockResolvedValue(over.existing ? { _id: 'x' } : null),
    create: jest.fn((doc: Record<string, unknown>) => {
      created.push(doc);
      return Promise.resolve({ _id: 'cert1', ...doc });
    }),
    findOne: jest.fn(),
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
    });
    expect(JSON.stringify(result)).not.toContain('secret@x.com');
    expect(certificateModel.findOne).toHaveBeenLastCalledWith({
      certificateID: 'TBM-2026-AAAA1111',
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
