import { applyDecorators, ExecutionContext, SetMetadata } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { SkipThrottle, type ThrottlerModuleOptions } from '@nestjs/throttler';
import { timingSafeEqual } from 'crypto';
import config from '../config';

/**
 * Rate limiting (proposal addendum 04).
 *
 * The frontends call the API from two places: the browser and their Next.js
 * server (NextAuth login/refresh and server-rendered public pages). A plain
 * per-IP limit would put every user of a Next server into one bucket, so:
 *
 * - `default`     — every route. Keyed by the verified user id when a valid
 *                   bearer token is present, else by client IP. Trusted
 *                   frontend servers may skip it with `x-internal-key`.
 * - `credentials` — opt-in via `@CredentialThrottle()`. Strict limit on
 *                   password/OTP endpoints, keyed by the submitted email so
 *                   brute force is capped per account regardless of origin.
 */
export const INTERNAL_KEY_HEADER = 'x-internal-key';
const CREDENTIAL_KEY = 'throttle:credentials';
const MINUTE = 60_000;
const jwt = new JwtService();

type CredentialKey = 'email' | 'ip';

/**
 * Applies the strict `credentials` limiter, keyed by request email (default) or
 * client IP, instead of the per-IP `default` limiter (NextAuth calls login from
 * its server, so an IP key would lump all users together).
 */
export const CredentialThrottle = (keyBy: CredentialKey = 'email') =>
  applyDecorators(
    SetMetadata(CREDENTIAL_KEY, keyBy),
    SkipThrottle({ default: true }),
  );

const clientIp = (req: Record<string, any>) =>
  String(req.ip ?? req.socket?.remoteAddress ?? 'unknown');

export function isTrustedInternalCall(req: Record<string, any>): boolean {
  const expected = config.internalApiKey;
  const given = req.headers?.[INTERNAL_KEY_HEADER];
  if (!expected || typeof given !== 'string') return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function defaultTracker(req: Record<string, any>): string {
  const header = req.headers?.authorization;
  if (typeof header === 'string' && header.startsWith('Bearer ')) {
    try {
      const payload = jwt.verify<{ id?: string }>(header.slice(7), {
        secret: config.jwt.accessTokenSecret,
      });
      if (payload?.id) return `user:${payload.id}`;
    } catch {
      // Invalid/expired token: fall through to IP; the auth guard rejects it anyway.
    }
  }
  return `ip:${clientIp(req)}`;
}

export function credentialTracker(
  req: Record<string, any>,
  context: ExecutionContext,
): string {
  const keyBy = credentialKeyOf(context);
  const email = req.body?.email;
  if (keyBy === 'email' && typeof email === 'string' && email.trim()) {
    return `email:${email.trim().toLowerCase()}`;
  }
  return `ip:${clientIp(req)}`;
}

function credentialKeyOf(context: ExecutionContext): CredentialKey | undefined {
  return Reflect.getMetadata(CREDENTIAL_KEY, context.getHandler()) as
    CredentialKey | undefined;
}

const disabledInTests = () =>
  config.env === 'test' && process.env.THROTTLE_IN_TESTS !== '1';

export function throttlerOptions(): ThrottlerModuleOptions {
  return {
    errorMessage: 'Too many requests; please slow down and try again shortly',
    throttlers: [
      {
        name: 'default',
        ttl: MINUTE,
        limit: config.throttle.globalPerMinute,
        getTracker: defaultTracker,
        skipIf: (context) =>
          disabledInTests() ||
          isTrustedInternalCall(context.switchToHttp().getRequest()),
      },
      {
        name: 'credentials',
        ttl: MINUTE,
        limit: config.throttle.authPerMinute,
        getTracker: credentialTracker,
        skipIf: (context) =>
          disabledInTests() || credentialKeyOf(context) === undefined,
      },
    ],
  };
}
