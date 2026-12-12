import { BadRequestException } from '@nestjs/common';
import { calculateFee } from '../engagement/engagement.service';
import { SettingsService } from './settings.service';

const build = (rows: { key: string; value: unknown }[] = []) => {
  const bulkWrite = jest.fn().mockResolvedValue({});
  const model = {
    find: () => ({ lean: () => Promise.resolve(rows) }),
    bulkWrite,
  };
  return { svc: new SettingsService(model as never), bulkWrite };
};

describe('SettingsService', () => {
  it('returns defaults until something is stored', async () => {
    const { svc } = build();
    expect(await svc.get('platformFeePercent')).toBe(10);
    expect(await svc.get('quizPassThreshold')).toBe(80);
  });

  it('uses stored values, ignoring corrupt or out-of-range ones', async () => {
    const { svc } = build([
      { key: 'platformFeePercent', value: 12.5 },
      { key: 'quizPassThreshold', value: 'lots' },
    ]);
    expect(await svc.get('platformFeePercent')).toBe(12.5);
    expect(await svc.get('quizPassThreshold')).toBe(80);
  });

  it('validates keys, types and ranges before writing', async () => {
    const { svc, bulkWrite } = build();
    await expect(svc.update({ nope: 1 })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(svc.update({ platformFeePercent: '15' })).rejects.toThrow(
      /must be a number/,
    );
    await expect(svc.update({ platformFeePercent: 80 })).rejects.toThrow(
      /between 0 and 50/,
    );
    await expect(svc.update({})).rejects.toThrow(/Nothing to update/);
    expect(bulkWrite).not.toHaveBeenCalled();
    await svc.update({ platformFeePercent: 15 });
    expect(bulkWrite).toHaveBeenCalledTimes(1);
  });
});

describe('calculateFee with a configurable percentage', () => {
  it('defaults to 10% and honours the setting', () => {
    expect(calculateFee(1000)).toEqual({
      projectValueCents: 100000,
      platformFeeCents: 10000,
    });
    expect(calculateFee(1000, 12.5).platformFeeCents).toBe(12500);
    expect(calculateFee(1000, 0).platformFeeCents).toBe(0);
  });
});
