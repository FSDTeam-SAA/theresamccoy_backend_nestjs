import { ForbiddenException } from '@nestjs/common';
import { Types } from 'mongoose';
import { fileUpload } from '../../helpers/fileUploder';
import { DocumentService } from './document.service';

const id = () => new Types.ObjectId();

describe('DocumentService access control', () => {
  const owner = id();
  const partner = id();
  const stranger = id();
  const engagementId = id();

  const doc = {
    _id: id(),
    ownerId: owner,
    engagementId,
    versions: [
      { key: 'k1', originalName: 'a.pdf', mime: 'application/pdf', size: 3 },
    ],
  };

  const build = () => {
    const docs = { findById: jest.fn().mockResolvedValue(doc) };
    const engagements = {
      findById: () => ({
        select: () => ({
          lean: () =>
            Promise.resolve({ businessId: partner, bookkeeperId: owner }),
        }),
      }),
    };
    jest
      .spyOn(fileUpload, 'getObject')
      .mockResolvedValue({ Body: 'stream' } as never);
    return new DocumentService(docs as never, engagements as never);
  };

  afterEach(() => jest.restoreAllMocks());

  it('lets the owner and an engagement participant download', async () => {
    const svc = build();
    await expect(
      svc.download({ id: String(owner), role: 'bookkeeper' }, String(doc._id)),
    ).resolves.toBeDefined();
    await expect(
      svc.download({ id: String(partner), role: 'business' }, String(doc._id)),
    ).resolves.toBeDefined();
  });

  it('rejects a non-participant but allows admin', async () => {
    const svc = build();
    await expect(
      svc.download({ id: String(stranger), role: 'business' }, String(doc._id)),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      svc.download({ id: String(stranger), role: 'admin' }, String(doc._id)),
    ).resolves.toBeDefined();
  });

  it('only the owner may delete', async () => {
    const svc = build();
    await expect(
      svc.remove({ id: String(partner), role: 'business' }, String(doc._id)),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
