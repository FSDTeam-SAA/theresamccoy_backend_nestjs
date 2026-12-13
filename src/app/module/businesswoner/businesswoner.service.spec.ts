import { HttpException } from '@nestjs/common';
import { Types } from 'mongoose';
import {
  BusinesswonerService,
  matchingFieldsChanged,
} from './businesswoner.service';
import { BusinesswonerStatus } from './entities/businesswoner.entity';

describe('matchingFieldsChanged', () => {
  const current = {
    industry: 'Retail',
    supportType: 'Full-time',
    engagementTypes: ['Audit Support', 'Financial Reporting'],
    website: 'https://a.example',
  };

  it('reports only matcher fields whose value changed', () => {
    expect(
      matchingFieldsChanged(current, {
        industry: 'Healthcare',
        supportType: 'Full-time',
        website: 'https://b.example',
      }),
    ).toEqual(['industry']);
  });

  it('ignores array order', () => {
    expect(
      matchingFieldsChanged(current, {
        engagementTypes: ['Financial Reporting', 'Audit Support'],
      }),
    ).toEqual([]);
  });
});

describe('BusinesswonerService.updateMyProfile', () => {
  const userId = new Types.ObjectId().toString();
  const businessId = new Types.ObjectId();

  function setup(status: BusinesswonerStatus) {
    const current = {
      _id: businessId,
      userId,
      status,
      industry: 'Retail',
      supportType: 'Full-time',
      changedFields: [] as string[],
    };
    const model = {
      findOne: jest.fn(() => ({ lean: jest.fn().mockResolvedValue(current) })),
      findOneAndUpdate: jest.fn(
        (_q: unknown, update: { $set: Record<string, unknown> }) =>
          Promise.resolve({ ...current, ...update.$set, businessName: 'Acme' }),
      ),
    };
    const events = { emit: jest.fn() };
    const service = new BusinesswonerService(
      model as never,
      {} as never,
      events as never,
    );
    return { service, model, events };
  }

  it('flags an approved profile for review when a matching field changes', async () => {
    const { service, model, events } = setup(BusinesswonerStatus.APPROVED);

    await service.updateMyProfile(userId, { industry: 'Healthcare' });

    const set = model.findOneAndUpdate.mock.calls[0][1].$set;
    expect(set.needsReview).toBe(true);
    expect(set.changedFields).toEqual(['industry']);
    expect(set.status).toBeUndefined();
    expect(events.emit).toHaveBeenCalledWith(
      'business.profile_changed',
      expect.objectContaining({ changedFields: ['industry'] }),
    );
  });

  it('does not flag a pending profile', async () => {
    const { service, model, events } = setup(BusinesswonerStatus.PENDING);

    await service.updateMyProfile(userId, { industry: 'Healthcare' });

    expect(
      model.findOneAndUpdate.mock.calls[0][1].$set.needsReview,
    ).toBeUndefined();
    expect(events.emit).not.toHaveBeenCalled();
  });

  it('does not flag non-matching edits', async () => {
    const { service, events } = setup(BusinesswonerStatus.APPROVED);

    await service.updateMyProfile(userId, { website: 'https://x.example' });

    expect(events.emit).not.toHaveBeenCalled();
  });

  it('404s when the profile does not exist', async () => {
    const { service, model } = setup(BusinesswonerStatus.APPROVED);
    model.findOne.mockReturnValueOnce({
      lean: jest.fn().mockResolvedValue(null),
    });

    await expect(service.updateMyProfile(userId, {})).rejects.toBeInstanceOf(
      HttpException,
    );
  });
});
