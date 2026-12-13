import { ConflictException, ForbiddenException } from '@nestjs/common';
import { Types } from 'mongoose';
import { EngagementService } from './engagement.service';

const businessId = new Types.ObjectId();
const bookkeeperId = new Types.ObjectId();
const milestoneId = new Types.ObjectId();

const build = (status = 'active') => {
  const engagement = {
    _id: new Types.ObjectId(),
    status,
    businessId,
    bookkeeperId,
    milestones: [{ _id: milestoneId, title: 'Import', status: 'pending' }],
  };
  const update = jest.fn().mockResolvedValue({ ok: true });
  const engagements = {
    findById: () => ({
      populate: () => ({ populate: () => Promise.resolve(engagement) }),
    }),
    findOneAndUpdate: update,
  };
  const svc = new EngagementService(
    engagements as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    { emit: jest.fn() } as never,
    { get: jest.fn(() => Promise.resolve(10)) } as never,
  );
  return { svc, update, id: String(engagement._id) };
};

const bookkeeper = { id: String(bookkeeperId), role: 'bookkeeper' } as never;
const business = { id: String(businessId), role: 'business' } as never;

describe('milestones', () => {
  it('lets the bookkeeper change status and stamps completion', async () => {
    const { svc, update, id } = build();
    await svc.updateMilestone(id, String(milestoneId), bookkeeper, {
      status: 'done',
    });
    const [filter, change] = update.mock.calls[0];
    expect(filter['milestones._id']).toBe(String(milestoneId));
    expect(change.$set['milestones.$.status']).toBe('done');
    expect(change.$set['milestones.$.completedAt']).toBeInstanceOf(Date);
  });

  it('clears completedAt when a milestone is reopened', async () => {
    const { svc, update, id } = build();
    await svc.updateMilestone(id, String(milestoneId), bookkeeper, {
      status: 'in_progress',
    });
    expect(update.mock.calls[0][1].$unset).toEqual({
      'milestones.$.completedAt': '',
    });
  });

  it('stops the bookkeeper editing planning fields', async () => {
    const { svc, id } = build();
    await expect(
      svc.updateMilestone(id, String(milestoneId), bookkeeper, {
        title: 'Hijack',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('stops the bookkeeper adding or removing milestones', async () => {
    const { svc, id } = build();
    await expect(
      svc.addMilestone(id, bookkeeper, { title: 'x' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      svc.removeMilestone(id, String(milestoneId), bookkeeper),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('lets the business plan, and only while the engagement is active', async () => {
    const active = build();
    await expect(
      active.svc.addMilestone(active.id, business, { title: 'Reconcile' }),
    ).resolves.toBeDefined();
    const done = build('completed');
    await expect(
      done.svc.addMilestone(done.id, business, { title: 'Late' }),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      done.svc.updateMilestone(done.id, String(milestoneId), bookkeeper, {
        status: 'done',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});
