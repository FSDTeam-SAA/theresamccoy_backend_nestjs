import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Types } from 'mongoose';
import { MAX_SHORTLIST, ShortlistService } from './shortlist.service';

const build = (
  opts: { exists?: boolean; count?: number; dup?: boolean } = {},
) => {
  const entries = {
    countDocuments: jest.fn().mockResolvedValue(opts.count ?? 0),
    create: jest.fn(() =>
      opts.dup
        ? Promise.reject(Object.assign(new Error('dup'), { code: 11000 }))
        : Promise.resolve({}),
    ),
    deleteOne: jest.fn().mockResolvedValue({}),
    find: () => ({
      sort: () => ({
        lean: () =>
          Promise.resolve([
            { bookkeeperId: new Types.ObjectId(), createdAt: new Date() },
          ]),
      }),
    }),
  };
  const bookkeepers = {
    exists: jest
      .fn()
      .mockResolvedValue(opts.exists === false ? null : { _id: 'x' }),
  };
  return {
    svc: new ShortlistService(entries as never, bookkeepers as never),
    entries,
    bookkeepers,
  };
};
const id = String(new Types.ObjectId());

describe('ShortlistService', () => {
  it('saves only approved bookkeepers', async () => {
    const { svc, bookkeepers } = build();
    await svc.add('u1', id);
    expect(bookkeepers.exists).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'approved' }),
    );
    await expect(
      build({ exists: false }).svc.add('u1', id),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('treats saving twice as success and caps the list', async () => {
    await expect(build({ dup: true }).svc.add('u1', id)).resolves.toHaveLength(
      1,
    );
    await expect(
      build({ count: MAX_SHORTLIST }).svc.add('u1', id),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('validates ids and scopes removal to the caller', async () => {
    await expect(build().svc.add('u1', 'nope')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    const { svc, entries } = build();
    await svc.remove('u1', id);
    expect(entries.deleteOne).toHaveBeenCalledWith({
      businessUserId: 'u1',
      bookkeeperId: new Types.ObjectId(id),
    });
  });
});
