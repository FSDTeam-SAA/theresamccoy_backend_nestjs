import { ConflictException } from '@nestjs/common';
import { Types } from 'mongoose';
import config from '../../config';
import { EngagementService } from './engagement.service';

const businessId = new Types.ObjectId();
const bookkeeperId = new Types.ObjectId();

function build(status = 'contacted') {
  const engagement = {
    _id: new Types.ObjectId(),
    status,
    businessId,
    bookkeeperId,
    projectTitle: 'Close',
  };
  const update = jest.fn(
    (_filter: unknown, change: { $set: Record<string, unknown> }) =>
      Promise.resolve({ ...engagement, ...change.$set }),
  );
  const engagements = {
    findById: () => ({
      populate: () => ({ populate: () => Promise.resolve(engagement) }),
    }),
    findOneAndUpdate: update,
  };
  const emit = jest.fn();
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
    { emit } as never,
    { get: jest.fn(() => Promise.resolve(10)) } as never,
  );
  return { svc, update, emit, id: String(engagement._id) };
}

const bookkeeper = { id: String(bookkeeperId), role: 'bookkeeper' } as never;
const business = { id: String(businessId), role: 'business' } as never;
const dto = { signature: ' Sam Lee ', accepted: true };

describe('typed signing', () => {
  const original = { ...config.docusign };
  afterEach(() => Object.assign(config.docusign, original));

  it('records an audit trail with the signer IP and browser', async () => {
    const { svc, update, id } = build('contacted');

    await svc.sign(id, bookkeeper, dto, {
      ip: '203.0.113.9',
      userAgent: 'Firefox',
    });

    const [filter, change] = update.mock.calls[0] as unknown as [
      { status: string },
      { $set: Record<string, unknown> },
    ];
    expect(filter.status).toBe('contacted');
    expect(change.$set).toMatchObject({
      status: 'bookkeeper_signed',
      bookkeeperSignature: 'Sam Lee',
      signingMethod: 'typed',
      bookkeeperSignatureAudit: expect.objectContaining({
        method: 'typed',
        ip: '203.0.113.9',
        userAgent: 'Firefox',
      }),
    });
  });

  it('the business signs second and moves the contract to payment', async () => {
    const { svc, update, emit, id } = build('bookkeeper_signed');

    await svc.sign(id, business, dto, { ip: '198.51.100.4' });

    const [filter, change] = update.mock.calls[0] as unknown as [
      { status: string },
      { $set: Record<string, unknown> },
    ];
    expect(filter.status).toBe('bookkeeper_signed');
    expect(change.$set).toMatchObject({
      status: 'awaiting_payment',
      businessSignatureAudit: expect.objectContaining({ ip: '198.51.100.4' }),
    });
    expect(emit).toHaveBeenCalledWith(
      'engagement.signed',
      expect.objectContaining({ signerRole: 'business' }),
    );
  });

  it('is blocked while DocuSign is on, so it cannot bypass the e-signature', async () => {
    Object.assign(config.docusign, {
      enabled: true,
      integrationKey: 'a',
      userId: 'b',
      accountId: 'c',
      privateKey: 'd',
      connectHmacKey: 'e',
    });
    const { svc, update, id } = build('contacted');

    await expect(svc.sign(id, bookkeeper, dto)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(update).not.toHaveBeenCalled();
    expect(svc.signingMode()).toEqual({ method: 'docusign' });
  });

  it('reports typed signing by default', () => {
    expect(build().svc.signingMode()).toEqual({ method: 'typed' });
  });

  it('refuses out-of-turn signatures', async () => {
    const { svc, update, id } = build('contacted');
    update.mockResolvedValueOnce(null as never);
    await expect(svc.sign(id, business, dto)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });
});
