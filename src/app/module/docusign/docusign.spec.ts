import {
  ConflictException,
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  createHmac,
  createPublicKey,
  createVerify,
  generateKeyPairSync,
} from 'node:crypto';
import { Types } from 'mongoose';
import config from '../../config';
import { envelopeIdFrom } from './docusign.controller';
import {
  b64url,
  buildJwtAssertion,
  verifyConnectSignature,
} from './docusign.client';
import { isDocusignEnabled } from './docusign.config';
import { ANCHORS, renderContractPdf } from './contract-pdf';
import { DocusignService } from './docusign.service';
import { EngagementService } from '../engagement/engagement.service';

describe('JWT assertion', () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });

  it('is an RS256 JWT with the DocuSign claims that verifies with the public key', () => {
    const jwt = buildJwtAssertion(
      {
        integrationKey: 'int-key',
        userId: 'user-guid',
        authServer: 'account-d.docusign.com',
        privateKey,
      },
      1_800_000_000,
    );
    const [header, claims, signature] = jwt.split('.');

    expect(JSON.parse(Buffer.from(header, 'base64url').toString())).toEqual({
      alg: 'RS256',
      typ: 'JWT',
    });
    expect(JSON.parse(Buffer.from(claims, 'base64url').toString())).toEqual({
      iss: 'int-key',
      sub: 'user-guid',
      aud: 'account-d.docusign.com',
      iat: 1_800_000_000,
      exp: 1_800_003_600,
      scope: 'signature impersonation',
    });
    const ok = createVerify('RSA-SHA256')
      .update(`${header}.${claims}`)
      .verify(createPublicKey(publicKey), Buffer.from(signature, 'base64url'));
    expect(ok).toBe(true);
    expect(jwt).not.toMatch(/[+/=]/);
  });

  it('base64url-encodes without padding', () => {
    expect(b64url('??>>')).toBe('Pz8-Pg');
  });
});

describe('Connect HMAC', () => {
  const body = Buffer.from('{"event":"envelope-completed"}');
  const sign = (key: string, payload = body) =>
    createHmac('sha256', key).update(payload).digest('base64');

  it('accepts a valid signature in any header slot', () => {
    expect(verifyConnectSignature(body, [undefined, sign('k')], 'k')).toBe(
      true,
    );
  });

  it('rejects a wrong key, a tampered body, a missing header and an unset key', () => {
    expect(verifyConnectSignature(body, [sign('other')], 'k')).toBe(false);
    expect(
      verifyConnectSignature(Buffer.from('{"event":"x"}'), [sign('k')], 'k'),
    ).toBe(false);
    expect(verifyConnectSignature(body, [undefined, undefined], 'k')).toBe(
      false,
    );
    expect(verifyConnectSignature(body, [sign('')], '')).toBe(false);
    expect(
      verifyConnectSignature(body, ['not-base64-of-right-length'], 'k'),
    ).toBe(false);
  });
});

describe('envelopeIdFrom', () => {
  const id = '11111111-2222-3333-4444-555555555555';
  it('reads data.envelopeId and rejects anything that is not a GUID', () => {
    expect(envelopeIdFrom({ data: { envelopeId: id } })).toBe(id);
    expect(envelopeIdFrom({ data: { envelopeId: '../../x' } })).toBeNull();
    expect(envelopeIdFrom({ data: {} })).toBeNull();
    expect(envelopeIdFrom(null)).toBeNull();
  });
});

describe('contract PDF', () => {
  it('renders a PDF and places both signature anchors', async () => {
    const pdf = await renderContractPdf({
      engagementId: 'eng1',
      projectTitle: 'Month-end close',
      projectDetails: 'Reconcile accounts monthly.\n'.repeat(60),
      contractText: 'Standard terms.',
      projectValueCents: 250000,
      platformFeeCents: 25000,
      currency: 'usd',
      deadline: new Date('2027-01-31'),
      scope: [{ title: 'Reconciliations' }],
      bookkeeperName: 'Sam Lee',
      businessName: 'Acme Bakery',
    });
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(2000);
    for (const anchor of Object.values(ANCHORS).flatMap((a) => [
      a.sign,
      a.date,
    ]))
      expect(anchor).toMatch(/^\/[a-z_]+\//);
  });
});

describe('isDocusignEnabled', () => {
  const original = { ...config.docusign };
  afterEach(() => Object.assign(config.docusign, original));

  it('needs the switch AND every credential', () => {
    Object.assign(config.docusign, {
      enabled: true,
      integrationKey: 'a',
      userId: 'b',
      accountId: 'c',
      privateKey: 'd',
      connectHmacKey: 'e',
    });
    expect(isDocusignEnabled()).toBe(true);
    config.docusign.connectHmacKey = '';
    expect(isDocusignEnabled()).toBe(false);
    config.docusign.connectHmacKey = 'e';
    config.docusign.enabled = false;
    expect(isDocusignEnabled()).toBe(false);
  });
});

describe('DocusignService', () => {
  const original = { ...config.docusign };
  const bkUser = new Types.ObjectId().toString();
  const bizUser = new Types.ObjectId().toString();
  const engId = new Types.ObjectId().toString();

  beforeEach(() =>
    Object.assign(config.docusign, {
      enabled: true,
      integrationKey: 'a',
      userId: 'b',
      accountId: 'c',
      privateKey: 'd',
      connectHmacKey: 'e',
      connectUrl: '',
    }),
  );
  afterEach(() => Object.assign(config.docusign, original));

  function setup(
    opts: {
      status?: string;
      envelopeId?: string;
      signers?: { recipientId: string; status: string; name?: string }[];
      signedDocs?: string[];
      businessSignedAt?: Date;
    } = {},
  ) {
    const state: Record<string, unknown> = {
      _id: engId,
      status: opts.status ?? 'contacted',
      docusignEnvelopeId: opts.envelopeId,
      signedDocumentIds: opts.signedDocs ?? [],
      businessSignedAt: opts.businessSignedAt,
      createdBy: new Types.ObjectId(),
      projectTitle: 'Close',
    };
    const populated = {
      ...state,
      projectDetails: 'd',
      projectValueCents: 10000,
      platformFeeCents: 1000,
      currency: 'usd',
      scopeSummary: [],
      businessId: {
        _id: bizUser,
        firstName: 'Biz',
        lastName: 'Owner',
        email: 'b@x.test',
      },
      bookkeeperId: {
        _id: bkUser,
        firstName: 'Book',
        lastName: 'Keeper',
        email: 'k@x.test',
      },
    };
    const query = (value: unknown) => {
      const q = {
        select: () => q,
        populate: () => q,
        lean: () => Promise.resolve(value),
        then: (r: (v: unknown) => unknown) => Promise.resolve(value).then(r),
      };
      return q;
    };
    const engagements = {
      findById: jest.fn(() =>
        query(state.docusignEnvelopeId ? state : populated),
      ),
      findOne: jest.fn(() => query(state)),
      updateOne: jest.fn(() => Promise.resolve({ modifiedCount: 1 })),
    };
    const client = {
      createEnvelope: jest.fn(() =>
        Promise.resolve('aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'),
      ),
      recipientViewUrl: jest.fn(() =>
        Promise.resolve('https://demo.docusign.net/sign/abc'),
      ),
      signers: jest.fn(() => Promise.resolve(opts.signers ?? [])),
      combinedDocument: jest.fn(() => Promise.resolve(Buffer.from('signed'))),
      certificate: jest.fn(() => Promise.resolve(Buffer.from('cert'))),
      voidEnvelope: jest.fn(() => Promise.resolve()),
    };
    const engagementService = {
      findOne: jest.fn(() => Promise.resolve(populated)),
      applySignature: jest.fn(() => Promise.resolve({})),
    };
    const documents = {
      createForEngagement: jest.fn(() =>
        Promise.resolve({ _id: new Types.ObjectId() }),
      ),
    };
    const users = {
      findById: jest.fn(() =>
        query({ firstName: 'Book', lastName: 'Keeper', email: 'k@x.test' }),
      ),
    };
    const service = new DocusignService(
      client as never,
      engagementService as unknown as EngagementService,
      documents as never,
      engagements as never,
      users as never,
    );
    return { service, client, engagementService, documents, engagements };
  }

  const bookkeeper = { id: bkUser, role: 'bookkeeper' } as never;
  const business = { id: bizUser, role: 'business' } as never;

  it('creates the envelope on first use, bookkeeper first, and returns the signing URL', async () => {
    const { service, client, engagements } = setup();

    const result = await service.signingUrl(engId, bookkeeper);

    expect(result.url).toBe('https://demo.docusign.net/sign/abc');
    const envelope = (
      client.createEnvelope.mock.calls[0] as unknown as [
        {
          signers: {
            recipientId: string;
            routingOrder: string;
            clientUserId: string;
          }[];
          pdf: Buffer;
        },
      ]
    )[0];
    expect(
      envelope.signers.map((s) => [s.recipientId, s.routingOrder]),
    ).toEqual([
      ['1', '1'],
      ['2', '2'],
    ]);
    expect(envelope.signers[0].clientUserId).toBe(bkUser);
    expect(envelope.pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(engagements.updateOne).toHaveBeenCalledWith(
      { _id: engId, docusignEnvelopeId: { $exists: false } },
      { $set: { docusignEnvelopeId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee' } },
    );
    const view = client.recipientViewUrl.mock.calls[0] as unknown as [
      string,
      { recipientId: string },
      string,
    ];
    expect(view[1].recipientId).toBe('1');
    expect(view[2]).toContain(
      `/dashboard/requests/contracts/${engId}?docusign=1`,
    );
  });

  it('reuses an existing envelope', async () => {
    const { service, client } = setup({ envelopeId: 'existing-env' });
    await service.signingUrl(engId, bookkeeper);
    expect(client.createEnvelope).not.toHaveBeenCalled();
    expect(
      (client.recipientViewUrl.mock.calls as unknown as string[][])[0][0],
    ).toBe('existing-env');
  });

  it('voids its duplicate when another request created the envelope first', async () => {
    const { service, client, engagements } = setup();
    engagements.updateOne.mockResolvedValueOnce({ modifiedCount: 0 });
    // The winner's id appears on the next read.
    let reads = 0;
    engagements.findById.mockImplementation(() => {
      reads++;
      const value =
        reads <= 2
          ? {
              projectTitle: 't',
              projectDetails: 'd',
              scopeSummary: [],
              currency: 'usd',
              projectValueCents: 1,
              platformFeeCents: 1,
              businessId: { _id: bizUser, email: 'b@x.test' },
              bookkeeperId: { _id: bkUser, email: 'k@x.test' },
            }
          : { docusignEnvelopeId: 'winner-env' };
      const q = {
        select: () => q,
        populate: () => q,
        lean: () => Promise.resolve(value),
        then: (r: (v: unknown) => unknown) => Promise.resolve(value).then(r),
      };
      return q;
    });

    await service.signingUrl(engId, bookkeeper);

    expect(client.voidEnvelope).toHaveBeenCalledWith(
      'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
      'Duplicate envelope',
    );
  });

  it('makes the business wait for the bookkeeper', async () => {
    const { service } = setup({ status: 'contacted' });
    await expect(service.signingUrl(engId, business)).rejects.toThrow(
      'The bookkeeper must sign first',
    );
  });

  it('refuses a stranger and refuses when DocuSign is off', async () => {
    const { service } = setup();
    await expect(
      service.signingUrl(engId, {
        id: new Types.ObjectId().toString(),
        role: 'business',
      } as never),
    ).rejects.toBeInstanceOf(ForbiddenException);
    config.docusign.enabled = false;
    await expect(service.signingUrl(engId, bookkeeper)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('applies completed signers in order, once, with DocuSign as the method', async () => {
    const { service, engagementService } = setup({
      status: 'contacted',
      envelopeId: 'env',
      signers: [
        { recipientId: '1', status: 'completed', name: 'Book Keeper' },
        { recipientId: '2', status: 'sent' },
      ],
    });

    const result = await service.syncEnvelope(engId);

    expect(result.signed).toEqual(['bookkeeper']);
    expect(engagementService.applySignature).toHaveBeenCalledTimes(1);
    expect(engagementService.applySignature).toHaveBeenCalledWith(
      engId,
      'bookkeeper',
      expect.objectContaining({
        method: 'docusign',
        signerName: 'Book Keeper',
      }),
    );
  });

  it('never signs the business before the bookkeeper has completed', async () => {
    const { service, engagementService } = setup({
      envelopeId: 'env',
      signers: [
        { recipientId: '1', status: 'sent' },
        { recipientId: '2', status: 'completed' },
      ],
    });
    await service.syncEnvelope(engId);
    expect(engagementService.applySignature).not.toHaveBeenCalled();
  });

  it('treats a concurrent duplicate signature as already done', async () => {
    const { service, engagementService } = setup({
      envelopeId: 'env',
      signers: [{ recipientId: '1', status: 'completed' }],
    });
    engagementService.applySignature.mockRejectedValueOnce(
      new ConflictException(),
    );
    await expect(service.syncEnvelope(engId)).resolves.toMatchObject({
      signed: [],
    });
  });

  it('files the signed contract and certificate once the business has signed', async () => {
    const { service, documents, engagements } = setup({
      status: 'awaiting_payment',
      envelopeId: 'env',
      businessSignedAt: new Date(),
      signers: [
        { recipientId: '1', status: 'completed' },
        { recipientId: '2', status: 'completed' },
      ],
    });

    await service.syncEnvelope(engId);

    expect(documents.createForEngagement).toHaveBeenCalledTimes(2);
    const titles = documents.createForEngagement.mock.calls.map(
      (c) => (c as unknown as [{ title: string }])[0].title,
    );
    expect(titles).toEqual([
      'Signed contract — Close',
      'Certificate of completion — Close',
    ]);
    expect(engagements.updateOne).toHaveBeenCalledWith(
      { _id: engId },
      { $set: { signedDocumentIds: [expect.any(String), expect.any(String)] } },
    );
  });

  it('does not file documents twice', async () => {
    const { service, documents } = setup({
      status: 'awaiting_payment',
      envelopeId: 'env',
      businessSignedAt: new Date(),
      signedDocs: ['a', 'b'],
      signers: [
        { recipientId: '1', status: 'completed' },
        { recipientId: '2', status: 'completed' },
      ],
    });
    await service.syncEnvelope(engId);
    expect(documents.createForEngagement).not.toHaveBeenCalled();
  });
});
