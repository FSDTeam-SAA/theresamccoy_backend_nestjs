import {
  applyDecorators,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  Logger,
  ServiceUnavailableException,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ApiHeader } from '@nestjs/swagger';
import type { Request } from 'express';
import config from '../config';

export const RECAPTCHA_HEADER = 'x-recaptcha-token';
const RECAPTCHA_ACTION_KEY = 'recaptcha:action';
const VERIFY_URL = 'https://www.google.com/recaptcha/api/siteverify';

/**
 * Declares the reCAPTCHA v3 action the frontend must use for this route
 * (`grecaptcha.execute(siteKey, { action })`). Use together with `RecaptchaGuard`.
 */
export const RecaptchaAction = (action: string) =>
  SetMetadata(RECAPTCHA_ACTION_KEY, action);

/** Guard + expected action + Swagger header doc in one decorator. */
export const RecaptchaProtected = (action: string) =>
  applyDecorators(
    RecaptchaAction(action),
    UseGuards(RecaptchaGuard),
    ApiHeader({
      name: RECAPTCHA_HEADER,
      required: false,
      description: `reCAPTCHA v3 token for action "${action}" (required when the server has RECAPTCHA_SECRET set)`,
    }),
  );

interface SiteVerifyResponse {
  success: boolean;
  score?: number;
  action?: string;
  'error-codes'?: string[];
}

/**
 * Bot protection for public forms (proposal addendum 02).
 * - Token comes from the `x-recaptcha-token` header so multipart and JSON bodies are treated alike.
 * - Disabled when RECAPTCHA_SECRET is unset (local dev/tests); production startup requires it.
 * - Fails closed: if Google can't be reached the request is rejected with 503.
 */
@Injectable()
export class RecaptchaGuard implements CanActivate {
  private readonly logger = new Logger(RecaptchaGuard.name);

  constructor(private readonly reflector: Reflector) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const secret = config.recaptcha.secret;
    if (!secret) return true;

    const req = context.switchToHttp().getRequest<Request>();
    const token = req.header(RECAPTCHA_HEADER);
    if (!token) throw this.rejected('reCAPTCHA token is missing');

    let result: SiteVerifyResponse;
    try {
      const response = await fetch(VERIFY_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          secret,
          response: token,
          ...(req.ip ? { remoteip: req.ip } : {}),
        }),
        signal: AbortSignal.timeout(5000),
      });
      result = (await response.json()) as SiteVerifyResponse;
    } catch (error) {
      this.logger.error(`reCAPTCHA verification unavailable: ${String(error)}`);
      throw new ServiceUnavailableException({
        message: 'Bot protection is temporarily unavailable; try again',
        code: 'RECAPTCHA_UNAVAILABLE',
      });
    }

    const expectedAction = this.reflector.get<string | undefined>(
      RECAPTCHA_ACTION_KEY,
      context.getHandler(),
    );
    if (!result.success) throw this.rejected('reCAPTCHA verification failed');
    if (expectedAction && result.action !== expectedAction)
      throw this.rejected('reCAPTCHA action mismatch');
    if ((result.score ?? 0) < config.recaptcha.minScore)
      throw this.rejected('reCAPTCHA score too low');
    return true;
  }

  private rejected(message: string) {
    return new ForbiddenException({ message, code: 'RECAPTCHA_FAILED' });
  }
}
