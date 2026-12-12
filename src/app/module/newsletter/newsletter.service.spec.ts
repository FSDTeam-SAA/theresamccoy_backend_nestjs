import { BadRequestException, NotFoundException } from '@nestjs/common';
import { createHash } from 'crypto';

jest.mock('../../helpers/sendMailer', () => ({
  __esModule: true,
  default: jest.fn().mockResolvedValue(undefined),
}));
import sendMailer from '../../helpers/sendMailer';
import { NewsletterService } from './newsletter.service';

const sha = (v: string) => createHash('sha256').update(v).digest('hex');

const build = (existing: Record<string, unknown> | null = null) => {
  const model = {
    findOne: jest.fn().mockResolvedValue(existing),
    create: jest.fn().mockResolvedValue({}),
    updateOne: jest.fn().mockResolvedValue({}),
    findOneAndUpdate: jest.fn(),
  };
  return { svc: new NewsletterService(model as never), model };
};

beforeEach(() => jest.clearAllMocks());

describe('subscribe', () => {
  it('stores a pending subscriber and emails a confirmation link without saving the raw token', async () => {
    const { svc, model } = build();
    await svc.subscribe('  Ada@Example.COM ');
    const doc = model.create.mock.calls[0][0];
    expect(doc).toMatchObject({ email: 'ada@example.com', status: 'pending' });
    const html = (sendMailer as jest.Mock).mock.calls[0][2] as string;
    const token = /token=([0-9a-f]{64})/.exec(html)![1];
    expect(doc.confirmTokenHash).toBe(sha(token));
    expect(JSON.stringify(doc)).not.toContain(token);
  });

  it('answers the same for an already confirmed address and sends nothing', async () => {
    const { svc, model } = build({ status: 'confirmed' });
    expect(await svc.subscribe('ada@example.com')).toEqual({ ok: true });
    expect(model.create).not.toHaveBeenCalled();
    expect(sendMailer).not.toHaveBeenCalled();
  });

  it('still succeeds when email delivery fails', async () => {
    (sendMailer as jest.Mock).mockRejectedValueOnce(new Error('smtp down'));
    const { svc } = build();
    await expect(svc.subscribe('ada@example.com')).resolves.toEqual({
      ok: true,
    });
  });

  it('rejects malformed addresses', async () => {
    await expect(build().svc.subscribe('not-an-email')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});

describe('confirm and unsubscribe', () => {
  it('confirms with a valid, unexpired token and clears it', async () => {
    const sub = {
      status: 'pending',
      confirmTokenExpiresAt: new Date(Date.now() + 60_000),
      save: jest.fn().mockResolvedValue({}),
    } as Record<string, unknown>;
    const { svc, model } = build();
    model.findOne.mockResolvedValue(sub);
    await svc.confirm('abc');
    expect(model.findOne).toHaveBeenCalledWith({
      confirmTokenHash: sha('abc'),
      status: 'pending',
    });
    expect(sub.status).toBe('confirmed');
    expect(sub.confirmTokenHash).toBeUndefined();
  });

  it('rejects unknown or expired tokens', async () => {
    const { svc, model } = build();
    model.findOne.mockResolvedValue(null);
    await expect(svc.confirm('nope')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    model.findOne.mockResolvedValue({
      status: 'pending',
      confirmTokenExpiresAt: new Date(Date.now() - 1000),
    });
    await expect(svc.confirm('old')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('unsubscribes by token and 404s on unknown ones', async () => {
    const { svc, model } = build();
    model.findOneAndUpdate
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce(null);
    await expect(svc.unsubscribe('t')).resolves.toEqual({ unsubscribed: true });
    await expect(svc.unsubscribe('x')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
