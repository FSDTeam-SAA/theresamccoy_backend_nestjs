import { BadRequestException } from '@nestjs/common';
import { Types } from 'mongoose';
import { EngagementService } from './engagement.service';

const businessId = new Types.ObjectId();
const bookkeeperId = new Types.ObjectId();
const docA = new Types.ObjectId();
const docB = new Types.ObjectId();

function build(opts: { found?: number } = {}) {
  const engagement = {
    _id: new Types.ObjectId(),
    status: 'active',
    paymentStatus: 'paid',
    contactUnlocked: true,
    businessId,
    bookkeeperId,
    projectTitle: 'Close',
  };
  const created: Record<string, unknown>[] = [];
  const messages = {
    create: jest.fn((value: Record<string, unknown>) => {
      const doc = { ...value, _id: new Types.ObjectId() };
      created.push(doc);
      return Promise.resolve({ ...doc, toObject: () => doc });
    }),
    find: jest.fn(() => ({
      sort: () => ({
        limit: () =>
          Promise.resolve([
            {
              toObject: () => ({
                _id: new Types.ObjectId(),
                text: 'see file',
                attachments: [docA, new Types.ObjectId()],
              }),
            },
          ]),
      }),
    })),
  };
  const vault = {
    countDocuments: jest.fn(() => Promise.resolve(opts.found ?? 0)),
    find: jest.fn(() => ({
      select: () =>
        Promise.resolve([
          {
            _id: docA,
            title: 'Trial balance',
            versions: [
              {
                key: 'private/s3/key.pdf',
                originalName: 'tb.pdf',
                mime: 'application/pdf',
                size: 1234,
              },
            ],
          },
        ]),
    })),
  };
  const emit = jest.fn();
  const svc = new EngagementService(
    {
      findById: () => ({
        populate: () => ({ populate: () => Promise.resolve(engagement) }),
      }),
    } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    messages as never,
    vault as never,
    {} as never,
    { emit } as never,
    { get: jest.fn(() => Promise.resolve(10)) } as never,
  );
  return { svc, messages, vault, emit, created, id: String(engagement._id) };
}

const bookkeeper = { id: String(bookkeeperId), role: 'bookkeeper' } as never;

describe('engagement messages with attachments', () => {
  it('sends a text-only message as before', async () => {
    const { svc, messages, emit, id } = build();

    await svc.sendMessage(id, bookkeeper, ' hello ');

    expect(messages.create).toHaveBeenCalledWith(
      expect.objectContaining({ text: 'hello', attachments: [] }),
    );
    expect(emit).toHaveBeenCalledWith(
      'engagement.message_sent',
      expect.objectContaining({ recipientId: String(businessId) }),
    );
  });

  it('allows a file-only message when every file belongs to this engagement', async () => {
    const { svc, vault, messages, id } = build({ found: 2 });

    await svc.sendMessage(id, bookkeeper, '', [String(docA), String(docB)]);

    expect(vault.countDocuments).toHaveBeenCalledWith({
      _id: { $in: [String(docA), String(docB)] },
      engagementId: id,
    });
    expect(messages.create).toHaveBeenCalledWith(
      expect.objectContaining({
        text: '',
        attachments: [String(docA), String(docB)],
      }),
    );
  });

  it('refuses files that are not filed under this engagement', async () => {
    const { svc, messages, id } = build({ found: 1 });

    await expect(
      svc.sendMessage(id, bookkeeper, 'x', [String(docA), String(docB)]),
    ).rejects.toThrow('Attachments must be files uploaded to this engagement');
    expect(messages.create).not.toHaveBeenCalled();
  });

  it('refuses an empty message with no files', async () => {
    const { svc, id } = build();
    await expect(svc.sendMessage(id, bookkeeper, '   ')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('describes attachments without leaking storage keys, and drops missing files', async () => {
    const { svc, id } = build();

    const [message] = (await svc.listMessages(id, bookkeeper)) as unknown as {
      attachments: Record<string, unknown>[];
    }[];

    expect(message.attachments).toEqual([
      {
        _id: docA,
        title: 'Trial balance',
        originalName: 'tb.pdf',
        mime: 'application/pdf',
        size: 1234,
      },
    ]);
    expect(JSON.stringify(message)).not.toContain('private/s3/key.pdf');
  });
});
