import { ConflictException, ForbiddenException } from '@nestjs/common';
import { Types } from 'mongoose';
import { DisputeService } from './dispute.service';

const businessId = new Types.ObjectId();
const bookkeeperId = new Types.ObjectId();
const engagementId = new Types.ObjectId();

const build = (
  opts: {
    status?: string;
    dup?: boolean;
    refundFails?: boolean;
    disputeStatus?: string;
  } = {},
) => {
  const engagement = {
    _id: engagementId,
    status: opts.status ?? 'active',
    businessId,
    bookkeeperId,
    projectTitle: 'P',
  };
  const dispute = {
    _id: new Types.ObjectId(),
    engagementId,
    raisedBy: businessId,
    status: opts.disputeStatus ?? 'open',
    thread: [] as unknown[],
    resolution: undefined as unknown,
    save: jest.fn(function (this: unknown) {
      return Promise.resolve(this);
    }),
  };
  const disputes = {
    create: jest.fn((doc: object) =>
      opts.dup
        ? Promise.reject(Object.assign(new Error('dup'), { code: 11000 }))
        : Promise.resolve({ _id: new Types.ObjectId(), ...doc }),
    ),
    findById: jest.fn(() => Promise.resolve(dispute)),
  };
  const engagements = { findById: jest.fn(() => Promise.resolve(engagement)) };
  const engagementService = {
    refundFee: opts.refundFails
      ? jest.fn().mockRejectedValue(new Error('stripe down'))
      : jest.fn().mockResolvedValue({}),
  };
  const events = { emit: jest.fn() };
  const svc = new DisputeService(
    disputes as never,
    engagements as never,
    engagementService as never,
    events as never,
  );
  return { svc, dispute, events, engagementService, disputes };
};
const business = { id: String(businessId), role: 'business' } as never;
const admin = { id: String(new Types.ObjectId()), role: 'admin' } as never;
const outsider = {
  id: String(new Types.ObjectId()),
  role: 'business',
} as never;

describe('opening disputes', () => {
  it('lets a participant open one on an active project and alerts admins', async () => {
    const { svc, events } = build();
    await svc.open(business, String(engagementId), 'Work not delivered');
    expect(events.emit).toHaveBeenCalledWith(
      'dispute.opened',
      expect.objectContaining({ engagementId: String(engagementId) }),
    );
  });
  it('rejects outsiders, unstarted projects, empty reasons and duplicates', async () => {
    await expect(
      build().svc.open(outsider, String(engagementId), 'x'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      build({ status: 'contacted' }).svc.open(
        business,
        String(engagementId),
        'x',
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      build().svc.open(business, String(engagementId), '  '),
    ).rejects.toThrow(/describe the problem/);
    await expect(
      build({ dup: true }).svc.open(business, String(engagementId), 'again'),
    ).rejects.toThrow(/already have an open dispute/);
  });
});

describe('resolving disputes', () => {
  it('refunds first, then closes and notifies both participants', async () => {
    const { svc, dispute, engagementService, events } = build();
    await svc.resolve(admin, String(dispute._id), 'Refunded in full', true);
    expect(engagementService.refundFee).toHaveBeenCalledWith(
      String(engagementId),
    );
    expect(dispute.status).toBe('resolved');
    expect(events.emit).toHaveBeenCalledWith(
      'dispute.resolved',
      expect.objectContaining({
        refunded: true,
        participantUserIds: [String(businessId), String(bookkeeperId)],
      }),
    );
  });
  it('keeps the dispute open if the refund fails', async () => {
    const { svc, dispute } = build({ refundFails: true });
    await expect(
      svc.resolve(admin, String(dispute._id), undefined, true),
    ).rejects.toThrow('stripe down');
    expect(dispute.status).toBe('open');
    expect(dispute.save).not.toHaveBeenCalled();
  });
  it('cannot resolve twice, and only participants or admins can write in the thread', async () => {
    const done = build({ disputeStatus: 'resolved' });
    await expect(
      done.svc.resolve(admin, String(done.dispute._id), undefined, false),
    ).rejects.toBeInstanceOf(ConflictException);
    const open = build();
    await expect(
      open.svc.addMessage(outsider, String(open.dispute._id), 'hi'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await open.svc.addMessage(
      admin,
      String(open.dispute._id),
      'Looking into it',
    );
    expect(open.dispute.status).toBe('under_review');
  });
});
