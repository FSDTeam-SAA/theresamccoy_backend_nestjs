import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import axios, { AxiosError, AxiosRequestConfig } from 'axios';
import { createHmac, createSign, timingSafeEqual } from 'node:crypto';
import config from '../../config';

/**
 * Minimal DocuSign eSignature client (ADR-0004): JWT grant authentication and
 * the five calls signing needs. It uses axios and Node's crypto, so the SDK is
 * not a dependency, and the HTTP layer is easy to fake in tests.
 */

const TOKEN_SAFETY_MS = 60_000;
const REQUEST_TIMEOUT_MS = 30_000;

export interface EnvelopeSigner {
  recipientId: string;
  /** sent | delivered | completed | declined … */
  status: string;
  signedDateTime?: string;
  clientUserId?: string;
  name?: string;
  email?: string;
}

export interface CreateEnvelopeInput {
  emailSubject: string;
  pdf: Buffer;
  documentName: string;
  signers: {
    recipientId: string;
    routingOrder: string;
    name: string;
    email: string;
    clientUserId: string;
    signAnchor: string;
    dateAnchor: string;
  }[];
  /** Public Connect webhook URL; omitted when not configured. */
  connectUrl?: string;
}

export const b64url = (input: Buffer | string) =>
  Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');

/** RS256 JWT assertion for the JWT grant (DocuSign "impersonation" scope). */
export function buildJwtAssertion(
  settings: {
    integrationKey: string;
    userId: string;
    authServer: string;
    privateKey: string;
  },
  nowSeconds = Math.floor(Date.now() / 1000),
) {
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64url(
    JSON.stringify({
      iss: settings.integrationKey,
      sub: settings.userId,
      aud: settings.authServer,
      iat: nowSeconds,
      exp: nowSeconds + 3600,
      scope: 'signature impersonation',
    }),
  );
  const signature = createSign('RSA-SHA256')
    .update(`${header}.${claims}`)
    .sign(settings.privateKey);
  return `${header}.${claims}.${b64url(signature)}`;
}

/**
 * Connect HMAC check: DocuSign sends base64(HMAC-SHA256(rawBody, key)) in
 * X-DocuSign-Signature-1 (and -2… while keys are being rotated).
 */
export function verifyConnectSignature(
  rawBody: Buffer,
  headerValues: (string | undefined)[],
  key: string,
) {
  if (!key) return false;
  const expected = createHmac('sha256', key).update(rawBody).digest();
  return headerValues.some((value) => {
    if (!value) return false;
    const given = Buffer.from(value, 'base64');
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
}

@Injectable()
export class DocusignClient {
  private readonly logger = new Logger(DocusignClient.name);
  private token: { value: string; expiresAt: number } | null = null;

  private async accessToken(): Promise<string> {
    if (this.token && this.token.expiresAt > Date.now() + TOKEN_SAFETY_MS)
      return this.token.value;
    const d = config.docusign;
    try {
      const { data } = await axios.post<{
        access_token: string;
        expires_in: number;
      }>(
        `https://${d.authServer}/oauth/token`,
        new URLSearchParams({
          grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
          assertion: buildJwtAssertion(d),
        }).toString(),
        {
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          timeout: REQUEST_TIMEOUT_MS,
        },
      );
      this.token = {
        value: data.access_token,
        expiresAt: Date.now() + data.expires_in * 1000,
      };
      return data.access_token;
    } catch (error) {
      this.logger.error(`DocuSign authentication failed: ${describe(error)}`);
      throw new ServiceUnavailableException(
        'Electronic signing is temporarily unavailable',
      );
    }
  }

  private async api<T>(
    method: 'get' | 'post' | 'put',
    path: string,
    options: { data?: unknown; responseType?: 'arraybuffer' } = {},
  ): Promise<T> {
    const d = config.docusign;
    const request: AxiosRequestConfig = {
      method,
      url: `${d.basePath}/v2.1/accounts/${d.accountId}${path}`,
      data: options.data,
      responseType: options.responseType,
      timeout: REQUEST_TIMEOUT_MS,
      headers: { Authorization: `Bearer ${await this.accessToken()}` },
    };
    try {
      return (await axios.request<T>(request)).data;
    } catch (error) {
      if ((error as AxiosError).response?.status === 401) this.token = null;
      this.logger.error(
        `DocuSign ${method} ${path} failed: ${describe(error)}`,
      );
      throw new ServiceUnavailableException(
        'Electronic signing is temporarily unavailable',
      );
    }
  }

  /** Creates and sends an envelope whose signers sign in order, embedded in our app. */
  async createEnvelope(input: CreateEnvelopeInput): Promise<string> {
    const body = {
      emailSubject: input.emailSubject,
      status: 'sent',
      documents: [
        {
          documentBase64: input.pdf.toString('base64'),
          name: input.documentName,
          fileExtension: 'pdf',
          documentId: '1',
        },
      ],
      recipients: {
        signers: input.signers.map((s) => ({
          recipientId: s.recipientId,
          routingOrder: s.routingOrder,
          name: s.name,
          email: s.email,
          // clientUserId makes the signer "captive": they sign inside our app.
          clientUserId: s.clientUserId,
          tabs: {
            signHereTabs: [
              {
                documentId: '1',
                anchorString: s.signAnchor,
                anchorUnits: 'pixels',
                anchorXOffset: '0',
                anchorYOffset: '-4',
              },
            ],
            dateSignedTabs: [
              {
                documentId: '1',
                anchorString: s.dateAnchor,
                anchorUnits: 'pixels',
                anchorXOffset: '0',
                anchorYOffset: '0',
              },
            ],
          },
        })),
      },
      ...(input.connectUrl
        ? {
            eventNotification: {
              url: input.connectUrl,
              loggingEnabled: 'true',
              requireAcknowledgment: 'true',
              includeHMAC: 'true',
              eventData: { version: 'restv2.1', format: 'json' },
              envelopeEvents: [
                { envelopeEventStatusCode: 'completed' },
                { envelopeEventStatusCode: 'declined' },
                { envelopeEventStatusCode: 'voided' },
              ],
              recipientEvents: [
                { recipientEventStatusCode: 'Completed' },
                { recipientEventStatusCode: 'Declined' },
              ],
            },
          }
        : {}),
    };
    const result = await this.api<{ envelopeId: string }>(
      'post',
      '/envelopes',
      {
        data: body,
      },
    );
    return result.envelopeId;
  }

  /** One-time URL that opens the signing ceremony for one recipient. */
  async recipientViewUrl(
    envelopeId: string,
    signer: {
      recipientId: string;
      name: string;
      email: string;
      clientUserId: string;
    },
    returnUrl: string,
  ): Promise<string> {
    const result = await this.api<{ url: string }>(
      'post',
      `/envelopes/${envelopeId}/views/recipient`,
      {
        data: {
          returnUrl,
          authenticationMethod: 'none',
          email: signer.email,
          userName: signer.name,
          clientUserId: signer.clientUserId,
          recipientId: signer.recipientId,
        },
      },
    );
    return result.url;
  }

  async signers(envelopeId: string): Promise<EnvelopeSigner[]> {
    const result = await this.api<{ signers?: EnvelopeSigner[] }>(
      'get',
      `/envelopes/${envelopeId}/recipients`,
    );
    return result.signers ?? [];
  }

  /** The signed contract (all documents merged) as a PDF. */
  combinedDocument(envelopeId: string): Promise<Buffer> {
    return this.binary(`/envelopes/${envelopeId}/documents/combined`);
  }

  /** DocuSign's certificate of completion: signer identities, IPs and timestamps. */
  certificate(envelopeId: string): Promise<Buffer> {
    return this.binary(`/envelopes/${envelopeId}/documents/certificate`);
  }

  async voidEnvelope(envelopeId: string, reason: string): Promise<void> {
    await this.api('put', `/envelopes/${envelopeId}`, {
      data: { status: 'voided', voidedReason: reason.slice(0, 200) },
    });
  }

  private async binary(path: string): Promise<Buffer> {
    const data = await this.api<ArrayBuffer>('get', path, {
      responseType: 'arraybuffer',
    });
    return Buffer.from(data);
  }
}

/** Log-safe description of an HTTP failure (never the request body or token). */
function describe(error: unknown) {
  const e = error as AxiosError<{ errorCode?: string; message?: string }>;
  if (e.response)
    return `${e.response.status} ${e.response.data?.errorCode ?? ''} ${
      e.response.data?.message ?? ''
    }`.trim();
  return e.message;
}
