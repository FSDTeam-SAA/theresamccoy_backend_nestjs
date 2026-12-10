import { Body, Controller, Get, INestApplication, Post } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import {
  SkipThrottle,
  ThrottlerGuard,
  ThrottlerModule,
} from '@nestjs/throttler';
import request from 'supertest';
import config from '../config';
import {
  CredentialThrottle,
  INTERNAL_KEY_HEADER,
  throttlerOptions,
} from './throttle.config';

@Controller()
class DummyController {
  @Get('open')
  open() {
    return 'ok';
  }
  @Post('login')
  @CredentialThrottle()
  login(@Body() body: { email?: string }) {
    return body.email ? 'ok' : 'ok';
  }
  @Post('refresh')
  @SkipThrottle()
  refresh() {
    return 'ok';
  }
}

describe('throttling', () => {
  let app: INestApplication;
  const saved = { ...config.throttle, key: config.internalApiKey };

  beforeEach(async () => {
    process.env.THROTTLE_IN_TESTS = '1';
    config.throttle.globalPerMinute = 3;
    config.throttle.authPerMinute = 2;
    config.internalApiKey = 'internal-secret';
    const moduleRef = await Test.createTestingModule({
      imports: [ThrottlerModule.forRoot(throttlerOptions())],
      controllers: [DummyController],
      providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterEach(async () => {
    await app.close();
    delete process.env.THROTTLE_IN_TESTS;
    config.throttle.globalPerMinute = saved.globalPerMinute;
    config.throttle.authPerMinute = saved.authPerMinute;
    config.internalApiKey = saved.key;
  });

  const hit = (n: number, make: () => request.Test) =>
    Array.from({ length: n }).reduce<Promise<number[]>>(
      async (acc) => [...(await acc), (await make()).status],
      Promise.resolve([]),
    );

  it('limits anonymous callers per IP on regular routes', async () => {
    const statuses = await hit(4, () =>
      request(app.getHttpServer()).get('/open'),
    );
    expect(statuses).toEqual([200, 200, 200, 429]);
  });

  it('gives each authenticated user their own bucket', async () => {
    const token = (id: string) =>
      new JwtService().sign({ id }, { secret: config.jwt.accessTokenSecret });
    const as = (id: string) => () =>
      request(app.getHttpServer())
        .get('/open')
        .set('Authorization', `Bearer ${token(id)}`);
    expect(await hit(3, as('user-a'))).toEqual([200, 200, 200]);
    // Same IP, different user: not affected by user-a's usage.
    expect(await hit(3, as('user-b'))).toEqual([200, 200, 200]);
  });

  it('lets trusted frontend servers bypass the per-client limit', async () => {
    const statuses = await hit(5, () =>
      request(app.getHttpServer())
        .get('/open')
        .set(INTERNAL_KEY_HEADER, 'internal-secret'),
    );
    expect(statuses.every((s) => s === 200)).toBe(true);
    const wrong = await hit(4, () =>
      request(app.getHttpServer())
        .get('/open')
        .set(INTERNAL_KEY_HEADER, 'nope'),
    );
    expect(wrong[3]).toBe(429);
  });

  it('limits credential routes per email, not per IP', async () => {
    const login = (email: string) => () =>
      request(app.getHttpServer()).post('/login').send({ email });
    expect(await hit(3, login('a@example.com'))).toEqual([201, 201, 429]);
    // Another account from the same IP (e.g. the NextAuth server) is unaffected.
    expect(await hit(2, login('B@Example.com'))).toEqual([201, 201]);
    // Email is normalised, so case changes don't get a fresh bucket.
    expect((await login('b@example.com')()).status).toBe(429);
  });

  it('does not limit routes that opt out', async () => {
    const statuses = await hit(6, () =>
      request(app.getHttpServer()).post('/refresh'),
    );
    expect(statuses.every((s) => s === 201)).toBe(true);
  });
});
