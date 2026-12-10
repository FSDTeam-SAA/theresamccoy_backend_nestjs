import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import config from '../config';
import { RecaptchaGuard } from './recaptcha.guard';

const context = (token?: string, action?: string): ExecutionContext => {
  const handler = () => undefined;
  if (action) Reflect.defineMetadata('recaptcha:action', action, handler);
  return {
    getHandler: () => handler,
    switchToHttp: () => ({
      getRequest: () => ({
        ip: '127.0.0.1',
        header: (name: string) =>
          name === 'x-recaptcha-token' ? token : undefined,
      }),
    }),
  } as unknown as ExecutionContext;
};

const mockGoogle = (body: object) =>
  jest
    .spyOn(global, 'fetch')
    .mockResolvedValue({ json: () => Promise.resolve(body) } as Response);

describe('RecaptchaGuard', () => {
  const guard = new RecaptchaGuard(new Reflector());
  const originalSecret = config.recaptcha.secret;

  afterEach(() => {
    config.recaptcha.secret = originalSecret;
    jest.restoreAllMocks();
  });

  it('is a no-op when no secret is configured', async () => {
    config.recaptcha.secret = undefined;
    const fetchSpy = jest.spyOn(global, 'fetch');
    await expect(guard.canActivate(context())).resolves.toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  describe('with a secret', () => {
    beforeEach(() => {
      config.recaptcha.secret = 'test-secret';
    });

    it('rejects a missing token', async () => {
      await expect(guard.canActivate(context())).rejects.toMatchObject({
        status: 403,
        response: { code: 'RECAPTCHA_FAILED' },
      });
    });

    it('accepts a successful high-score token for the expected action', async () => {
      const fetchSpy = mockGoogle({
        success: true,
        score: 0.9,
        action: 'register',
      });
      await expect(guard.canActivate(context('tok', 'register'))).resolves.toBe(
        true,
      );
      const body = (
        fetchSpy.mock.calls[0][1]?.body as URLSearchParams
      ).toString();
      expect(body).toContain('secret=test-secret');
      expect(body).toContain('response=tok');
    });

    it.each([
      [{ success: false }, 'failed'],
      [{ success: true, score: 0.1, action: 'register' }, 'score'],
      [{ success: true, score: 0.9, action: 'login' }, 'action'],
    ])('rejects %j (%s)', async (body: object, reason: string) => {
      expect(reason).toBeTruthy();
      mockGoogle(body);
      await expect(
        guard.canActivate(context('tok', 'register')),
      ).rejects.toMatchObject({ status: 403 });
    });

    it('fails closed with 503 when Google is unreachable', async () => {
      jest.spyOn(global, 'fetch').mockRejectedValue(new Error('ECONNRESET'));
      await expect(guard.canActivate(context('tok'))).rejects.toMatchObject({
        status: 503,
        response: { code: 'RECAPTCHA_UNAVAILABLE' },
      });
    });
  });
});
