import cookieParser from 'cookie-parser';
import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { getConnectionToken, getModelToken } from '@nestjs/mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { Connection, Model, Types } from 'mongoose';
import request from 'supertest';
import path from 'path';
import { createHash } from 'crypto';

describe('isolated MongoDB API workflows', () => {
  let mongo: MongoMemoryServer;
  let app: INestApplication;
  let connection: Connection;
  let adminToken: string, businessToken: string, bookkeeperToken: string;
  let businessId: string, bookkeeperId: string;
  const model = (name: string): Model<any> => app.get(getModelToken(name));
  const api = () => request(app.getHttpServer());
  const auth = (token: string) => 'Bearer ' + token;
  beforeAll(async () => {
    process.env.MONGOMS_DOWNLOAD_DIR = path.join(
      process.cwd(),
      '.tmp',
      'mongodb-binaries',
    );
    mongo = await MongoMemoryServer.create();
    // These overrides precede all application imports: never use the user's configured database or services.
    process.env.MONGO_URI = mongo.getUri('backend_api_test');
    process.env.NODE_ENV = 'test';
    process.env.STRIPE_SECRET_KEY = '';
    process.env.STRIPE_WEBHOOK_SECRET = '';
    process.env.EMAIL_HOST = '';
    process.env.AWS_BUCKET_NAME = '';
    process.env.ACCESS_TOKEN_SECRET = 'isolated-test-access-secret';
    process.env.REFRESH_TOKEN_SECRET = 'isolated-test-refresh-secret';
    const { AppModule } = require('../src/app.module');
    const { UtilsInterceptor } = require('../src/app/utils/utils.interceptor');
    const {
      GlobalExceptionFilter,
    } = require('../src/app/middlewares/globalErrors.filter');
    const { HttpAdapterHost } = require('@nestjs/core');
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication({ logger: false });
    app.setGlobalPrefix('api/v1', { exclude: [''] });
    app.use(cookieParser());
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true }),
    );
    app.useGlobalInterceptors(new UtilsInterceptor());
    app.useGlobalFilters(new GlobalExceptionFilter(app.get(HttpAdapterHost)));
    const { setupApiDocumentation } = require('../src/app/swagger/document');
    setupApiDocumentation(app);
    await app.init();
    connection = app.get(getConnectionToken());
    await Promise.all(
      connection.modelNames().map((name) => connection.model(name).init()),
    );
    await model('User').create({
      firstName: 'Admin',
      lastName: 'Test',
      email: 'admin@example.com',
      password: 'Integration123!',
      role: 'admin',
    });
    for (const role of ['business', 'bookkeeper']) {
      const response = await api()
        .post('/api/v1/auth/register')
        .send({
          firstName: role,
          lastName: 'Test',
          email: role + '@example.com',
          password: 'Integration123!',
          role,
        })
        .expect(201);
      if (role === 'business') businessId = response.body.data._id;
      else bookkeeperId = response.body.data._id;
      expect(response.body.data).not.toHaveProperty('password');
    }
    // Registration now requires email verification (covered by its own test below).
    await model('User').updateMany(
      { email: { $in: ['business@example.com', 'bookkeeper@example.com'] } },
      { $set: { isEmailVerified: true } },
    );
    const login = async (email: string) =>
      (
        await api()
          .post('/api/v1/auth/login')
          .send({ email, password: 'Integration123!' })
          .expect(200)
      ).body.data.accessToken;
    adminToken = await login('admin@example.com');
    businessToken = await login('business@example.com');
    bookkeeperToken = await login('bookkeeper@example.com');
  });
  afterAll(async () => {
    if (app) await app.close();
    if (mongo) await mongo.stop();
  });

  it('keeps refresh in an HttpOnly cookie and renews access without login', async () => {
    const session = request.agent(app.getHttpServer());
    const login = await session
      .post('/api/v1/auth/login')
      .send({ email: 'bookkeeper@example.com', password: 'Integration123!' })
      .expect(200);
    expect(login.body.data.refreshToken).toBeUndefined();
    const cookies = login.headers['set-cookie'] as unknown as string[];
    const refreshCookie = cookies.find((cookie) =>
      cookie.startsWith('refreshToken='),
    );
    expect(refreshCookie).toContain('HttpOnly');
    expect(refreshCookie).toContain('Max-Age=');
    expect(refreshCookie).toContain('SameSite=Lax');
    const { JwtService } = require('@nestjs/jwt');
    const expired = new JwtService().sign(
      { id: bookkeeperId, role: 'bookkeeper', tokenVersion: 0 },
      { secret: process.env.ACCESS_TOKEN_SECRET, expiresIn: -1 },
    );
    await session
      .get('/api/v1/user/profile')
      .set('Authorization', auth(expired))
      .expect(401);
    const refreshed = await session.post('/api/v1/auth/refresh').expect(200);
    expect(typeof refreshed.body.data.accessToken).toBe('string');
    await session
      .get('/api/v1/user/profile')
      .set('Authorization', auth(refreshed.body.data.accessToken))
      .expect(200);
    const logout = await session.post('/api/v1/auth/logout').expect(200);
    expect(String(logout.headers['set-cookie'])).toContain('refreshToken=;');
    await session.post('/api/v1/auth/refresh').expect(401);
    await api()
      .post('/api/v1/auth/refresh')
      .set('Cookie', 'refreshToken=invalid-token')
      .expect(401);
  });

  it('requires email verification after self-registration', async () => {
    const email = 'verify-me@example.com';
    await api()
      .post('/api/v1/auth/register')
      .send({
        firstName: 'Verify',
        lastName: 'Me',
        email,
        password: 'Integration123!',
        role: 'bookkeeper',
      })
      .expect(201);
    const blocked = await api()
      .post('/api/v1/auth/login')
      .send({ email, password: 'Integration123!' })
      .expect(403);
    expect(blocked.body.code).toBe('EMAIL_NOT_VERIFIED');
    // A wrong password must not reveal verification status.
    await api()
      .post('/api/v1/auth/login')
      .send({ email, password: 'Wrong-password1!' })
      .expect(401);
    // Code storage: hashed and never selected by default.
    const stored = await model('User')
      .findOne({ email })
      .select('+emailOtpHash')
      .lean<any>();
    expect(stored.isEmailVerified).toBe(false);
    expect(stored.emailOtpHash).toMatch(/^[a-f0-9]{64}$/);
    await model('User').updateOne(
      { email },
      {
        $set: {
          emailOtpHash: createHash('sha256').update('654321').digest('hex'),
          emailOtpExpiry: new Date(Date.now() + 60000),
          emailOtpAttempts: 0,
        },
      },
    );
    await api()
      .post('/api/v1/auth/verify-email')
      .send({ email, otp: '000000' })
      .expect(400);
    await api()
      .post('/api/v1/auth/verify-email')
      .send({ email, otp: '654321' })
      .expect(200);
    // Single use.
    await api()
      .post('/api/v1/auth/verify-email')
      .send({ email, otp: '654321' })
      .expect(400);
    await api()
      .post('/api/v1/auth/login')
      .send({ email, password: 'Integration123!' })
      .expect(200);
    // Resend never reveals whether an account exists or is already verified.
    for (const target of [email, 'nobody@example.com']) {
      const res = await api()
        .post('/api/v1/auth/resend-verification')
        .send({ email: target })
        .expect(200);
      expect(res.body.data.message).toMatch(/If the account exists/);
    }
    // Accounts created before this feature (no flag) can still sign in.
    await model('User').create({
      firstName: 'Legacy',
      lastName: 'User',
      email: 'legacy@example.com',
      password: 'Integration123!',
      role: 'business',
    });
    await api()
      .post('/api/v1/auth/login')
      .send({ email: 'legacy@example.com', password: 'Integration123!' })
      .expect(200);
  });

  it('persists CMS content and keeps unpublished pages private', async () => {
    const page = {
      published: false,
      sections: [{ key: 'hero', title: 'Marketplace', items: [] }],
    };
    await api()
      .put('/api/v1/content/admin/home')
      .set('Authorization', auth(adminToken))
      .send(page)
      .expect(200);
    await api().get('/api/v1/content/home').expect(404);
    await api()
      .put('/api/v1/content/admin/home')
      .set('Authorization', auth(adminToken))
      .send({ ...page, published: true })
      .expect(200);
    const response = await api().get('/api/v1/content/home').expect(200);
    expect(response.body.data.sections[0].title).toBe('Marketplace');
  });
  it('enforces ownership and publishes only approved marketplace profiles', async () => {
    const response = await api()
      .post('/api/v1/bookkeeper')
      .set('Authorization', auth(bookkeeperToken))
      .send({
        firstName: 'Book',
        lastName: 'Keeper',
        email: 'bookkeeper@example.com',
      })
      .expect(201);
    const id = response.body.data._id;
    await api()
      .get('/api/v1/bookkeeper/' + id)
      .expect(404);
    await api()
      .patch('/api/v1/bookkeeper/' + id + '/review')
      .set('Authorization', auth(adminToken))
      .send({ status: 'approved' })
      .expect(200);
    await api()
      .get('/api/v1/bookkeeper/' + id)
      .expect(200);
    const other = await model('User').create({
      firstName: 'Other',
      lastName: 'User',
      email: 'other@example.com',
      password: 'Integration123!',
      role: 'bookkeeper',
    });
    const otherProfile = await model('Bookkeeper').create({
      userId: other._id,
    });
    await api()
      .post('/api/v1/bookkeeper/' + otherProfile._id + '/skills')
      .set('Authorization', auth(bookkeeperToken))
      .send({ xero: 'Advanced' })
      .expect(403);
    expect(
      (await model('Bookkeeper').findById(otherProfile._id)).xero,
    ).toBeUndefined();
  });
  it('saves the Figma application documents as multipart and submits only complete profiles', async () => {
    await api()
      .post('/api/v1/bookkeeper/profile/me/application/submit')
      .set('Authorization', auth(bookkeeperToken))
      .expect(400);
    const { fileUpload } = require('../src/app/helpers/fileUploder');
    const upload = jest
      .spyOn(fileUpload, 'uploadToS3')
      .mockImplementation(async (file: any) => ({
        url: 'https://example.com/' + file.originalname,
        public_id: file.originalname,
      }));
    try {
      const response = await api()
        .patch('/api/v1/bookkeeper/profile/me')
        .set('Authorization', auth(bookkeeperToken))
        .field('skills', JSON.stringify(['Xero', 'Payroll']))
        .field('specializations', JSON.stringify(['Retail']))
        .field(
          'certifications',
          JSON.stringify([{ title: 'Xero Advisor', year: 2024 }]),
        )
        .field(
          'educationalQualification',
          'Bachelor of Business Administration',
        )
        .field('yearsOfExperience', '6')
        .attach('uploadResume', Buffer.from('%PDF-1.4 test'), {
          filename: 'resume.pdf',
          contentType: 'application/pdf',
        })
        .attach('coverLetter', Buffer.from('%PDF-1.4 cover'), {
          filename: 'cover.pdf',
          contentType: 'application/pdf',
        })
        .attach('certificationFiles', Buffer.from('%PDF-1.4 cert'), {
          filename: 'cert.pdf',
          contentType: 'application/pdf',
        })
        .expect(200);
      expect(response.body.data).toMatchObject({
        educationalQualification: 'Bachelor of Business Administration',
        yearsOfExperience: 6,
        uploadResume: 'https://example.com/resume.pdf',
        coverLetterUrl: 'https://example.com/cover.pdf',
      });
      expect(response.body.data.certifications[0].fileUrl).toBe(
        'https://example.com/cert.pdf',
      );
      expect(upload).toHaveBeenCalledTimes(3);
      const submitted = await api()
        .post('/api/v1/bookkeeper/profile/me/application/submit')
        .set('Authorization', auth(bookkeeperToken))
        .expect(201);
      expect(submitted.body.data).toMatchObject({
        applicationStatus: 'submitted',
        status: 'pending',
      });
      await api()
        .post('/api/v1/bookkeeper/profile/me/application/submit')
        .set('Authorization', auth(bookkeeperToken))
        .expect(409);
      upload.mockClear();
      await api()
        .patch('/api/v1/bookkeeper/profile/me')
        .set('Authorization', auth(bookkeeperToken))
        .attach('uploadResume', Buffer.from('not a PDF'), {
          filename: 'bad.png',
          contentType: 'image/png',
        })
        .expect(400);
      expect(upload).not.toHaveBeenCalled();
    } finally {
      upload.mockRestore();
    }
  });

  it('does not let a profile edit change the account sign-in email', async () => {
    const before = await model('User').findById(bookkeeperId).lean<any>();
    const response = await api()
      .patch('/api/v1/bookkeeper/profile/me')
      .set('Authorization', auth(bookkeeperToken))
      .send({ email: 'attacker@example.com', phoneNumber: '+1 555 010 4040' })
      .expect(200);
    // The profile's contact fields update…
    expect(response.body.data.phoneNumber).toBe('+1 555 010 4040');
    // …but the sign-in identity is untouched, and still verified.
    const after = await model('User').findById(bookkeeperId).lean<any>();
    expect(after.email).toBe(before.email);
    expect(after.isEmailVerified).toBe(true);
    expect(after.phoneNumber).toBe('+1 555 010 4040');
    await api()
      .post('/api/v1/auth/login')
      .send({ email: before.email, password: 'Integration123!' })
      .expect(200);
  });

  it('attaches uploaded files to the intended certification/portfolio item (uploadIndex)', async () => {
    const { fileUpload } = require('../src/app/helpers/fileUploder');
    const upload = jest
      .spyOn(fileUpload, 'uploadToS3')
      .mockImplementation(async (file: any) => ({
        url: 'https://example.com/' + file.originalname,
        public_id: file.originalname,
      }));
    const pdf = (name: string) => ({
      filename: name,
      contentType: 'application/pdf',
    });
    const patch = () =>
      api()
        .patch('/api/v1/bookkeeper/profile/me')
        .set('Authorization', auth(bookkeeperToken));
    try {
      // Two certifications that already have documents…
      const first = await patch()
        .field(
          'certifications',
          JSON.stringify([
            { title: 'A', year: 2020 },
            { title: 'B', year: 2021 },
          ]),
        )
        .attach('certificateDocuments', Buffer.from('%PDF a'), pdf('a.pdf'))
        .attach('certificateDocuments', Buffer.from('%PDF b'), pdf('b.pdf'))
        .expect(200);
      expect(first.body.data.certifications.map((c: any) => c.fileUrl)).toEqual(
        ['https://example.com/a.pdf', 'https://example.com/b.pdf'],
      );
      // …then a third, with only ITS file uploaded. Positional matching would
      // have attached c.pdf to item 0 ("A"); uploadIndex attaches it to "C".
      const existing = first.body.data.certifications.map((c: any) => ({
        title: c.title,
        year: c.year,
        fileUrl: c.fileUrl,
      }));
      const second = await patch()
        .field(
          'certifications',
          JSON.stringify([
            ...existing,
            { title: 'C', year: 2022, uploadIndex: 0 },
          ]),
        )
        .attach('certificateDocuments', Buffer.from('%PDF c'), pdf('c.pdf'))
        .expect(200);
      expect(
        second.body.data.certifications.map((c: any) => [c.title, c.fileUrl]),
      ).toEqual([
        ['A', 'https://example.com/a.pdf'],
        ['B', 'https://example.com/b.pdf'],
        ['C', 'https://example.com/c.pdf'],
      ]);
      expect(second.body.data.certifications[2]).not.toHaveProperty(
        'uploadIndex',
      );

      // Portfolio uses the same routing; items without uploadIndex get no file.
      const portfolio = await patch()
        .field(
          'portfolio',
          JSON.stringify([{ title: 'P1' }, { title: 'P2', uploadIndex: 0 }]),
        )
        .attach('portfolioFiles', Buffer.from('%PDF p'), pdf('p2.pdf'))
        .expect(200);
      expect(
        portfolio.body.data.portfolio.map((p: any) => [p.title, p.fileUrl]),
      ).toEqual([
        ['P1', undefined],
        ['P2', 'https://example.com/p2.pdf'],
      ]);

      // Without uploadIndex the old positional behaviour is unchanged.
      const positional = await patch()
        .field('portfolio', JSON.stringify([{ title: 'Q1' }, { title: 'Q2' }]))
        .attach('portfolioFiles', Buffer.from('%PDF q'), pdf('q1.pdf'))
        .expect(200);
      expect(positional.body.data.portfolio[0].fileUrl).toBe(
        'https://example.com/q1.pdf',
      );

      // An index that points at no uploaded file is rejected, not ignored.
      upload.mockClear();
      await patch()
        .field('portfolio', JSON.stringify([{ title: 'Z', uploadIndex: 3 }]))
        .attach('portfolioFiles', Buffer.from('%PDF z'), pdf('z.pdf'))
        .expect(400);
      expect(upload).not.toHaveBeenCalled();
    } finally {
      upload.mockRestore();
    }
  });

  it('enforces assessment prerequisites on list, open and save; rejects cycles', async () => {
    const createForm = async (payload: any) =>
      (
        await api()
          .post('/api/v1/admin/application-forms')
          .set('Authorization', auth(adminToken))
          .send(payload)
          .expect(201)
      ).body.data;
    const first = await createForm({
      title: 'Core bookkeeping',
      status: 'published',
      durationMinutes: 45,
      sections: [],
    });
    const second = await createForm({
      title: 'Software proficiency',
      status: 'published',
      durationMinutes: 30,
      prerequisiteFormId: first._id,
      sections: [],
    });
    const list = await api()
      .get('/api/v1/applications/forms/published')
      .set('Authorization', auth(bookkeeperToken))
      .expect(200);
    expect(
      list.body.data.find((item: any) => item._id === second._id),
    ).toMatchObject({
      locked: true,
      durationMinutes: 30,
      assessmentStatus: 'locked',
    });
    await api()
      .get('/api/v1/applications/form/' + second._id)
      .set('Authorization', auth(bookkeeperToken))
      .expect(403);
    await api()
      .post('/api/v1/applications/save')
      .set('Authorization', auth(bookkeeperToken))
      .send({
        candidateName: 'Bookkeeper',
        date: '2026-11-12',
        positionName: 'Bookkeeper',
        time: 30,
        formId: second._id,
        answers: [],
      })
      .expect(403);
    await api()
      .patch('/api/v1/admin/application-forms/' + first._id)
      .set('Authorization', auth(adminToken))
      .send({ prerequisiteFormId: second._id })
      .expect(400);
    await model('ApplicationSubmission').create({
      userId: bookkeeperId,
      formId: first._id,
      formVersion: 1,
      status: 'approved',
      score: 82,
    });
    const unlocked = await api()
      .get('/api/v1/applications/forms/published')
      .set('Authorization', auth(bookkeeperToken))
      .expect(200);
    expect(
      unlocked.body.data.find((item: any) => item._id === second._id).locked,
    ).toBe(false);
    await api()
      .get('/api/v1/applications/form/' + second._id)
      .set('Authorization', auth(bookkeeperToken))
      .expect(200);
    const dashboard = await api()
      .get('/api/v1/dashboard/me')
      .set('Authorization', auth(bookkeeperToken))
      .expect(200);
    expect(dashboard.body.data.assessmentScore).toBe(82);
    expect(dashboard.body.data.profileCompletion.percentage).toBeGreaterThan(0);
  });

  it('allows assessment drafts but requires answers before final submission', async () => {
    const form = await model('ApplicationForm').create({
      title: 'Required assessment',
      status: 'published',
      sections: [
        {
          sectionNumber: 1,
          title: 'Basics',
          questions: [
            {
              number: '1',
              title: 'Explain double-entry',
              type: 'text',
              required: true,
            },
          ],
        },
      ],
    });
    const payload = {
      candidateName: 'Bookkeeper',
      date: '2026-11-12',
      positionName: 'Bookkeeper',
      time: 45,
      formId: String(form._id),
      answers: [] as any[],
    };
    const draft = await api()
      .post('/api/v1/applications/save')
      .set('Authorization', auth(bookkeeperToken))
      .send(payload)
      .expect(200);
    const submit = '/api/v1/applications/' + draft.body.data._id + '/submit';
    await api()
      .patch(submit)
      .set('Authorization', auth(bookkeeperToken))
      .expect(400);
    payload.answers = [
      {
        questionId: String(form.sections[0].questions[0]._id),
        value: 'Every transaction has balanced debits and credits.',
      },
    ];
    await api()
      .post('/api/v1/applications/save')
      .set('Authorization', auth(bookkeeperToken))
      .send({ ...payload, answers: [payload.answers[0], payload.answers[0]] })
      .expect(400);
    await api()
      .post('/api/v1/applications/save')
      .set('Authorization', auth(bookkeeperToken))
      .send(payload)
      .expect(200);
    await api()
      .patch(submit)
      .set('Authorization', auth(bookkeeperToken))
      .expect(200);
    await api()
      .patch(submit)
      .set('Authorization', auth(bookkeeperToken))
      .expect(400);
  });

  it('serves an importable Swagger contract with multipart fields and valid references', async () => {
    const initScript = await api()
      .get('/api/docs/swagger-ui-init.js')
      .expect(200);
    expect(initScript.text).toContain('swaggerRequestInterceptor');
    expect(initScript.text).toContain('swaggerResponseInterceptor');
    const response = await api().get('/api/docs-json').expect(200);
    const spec = response.body;
    expect(Object.keys(spec.components.securitySchemes)).toEqual([
      'access-token',
    ]);
    const multipart =
      spec.paths['/api/v1/bookkeeper/profile/me'].patch.requestBody.content[
        'multipart/form-data'
      ].schema;
    expect(multipart.properties.certifications.type).toBe('string');
    expect(multipart.properties.uploadResume.format).toBe('binary');
    expect(multipart.properties.coverLetter.format).toBe('binary');
    expect(multipart.properties.certificationFiles.items.format).toBe('binary');
    expect(
      spec.paths['/api/v1/bookkeeper/profile/me/application/submit'].post
        .security,
    ).toEqual([{ 'access-token': [] }]);
    const inspect = (value: any) => {
      if (!value || typeof value !== 'object') return;
      if (typeof value.$ref === 'string' && value.$ref.startsWith('#/')) {
        const target = value.$ref
          .slice(2)
          .split('/')
          .reduce(
            (current: any, key: string) =>
              current?.[key.replace(/~1/g, '/').replace(/~0/g, '~')],
            spec,
          );
        expect(target).toBeDefined();
      }
      Object.values(value).forEach(inspect);
    };
    inspect(spec);
    for (const [route, pathItem] of Object.entries(spec.paths) as any) {
      for (const method of ['get', 'post', 'put', 'patch', 'delete']) {
        const operation = pathItem[method];
        if (!operation || route === '/api/v1/webhook') continue;
        const success = Object.keys(operation.responses).find((key) =>
          /^2\d\d$/.test(key),
        );
        expect(success).toBeDefined();
        expect(operation.responses[success!].content).toBeUndefined();
        expect(operation.responses['401']).toBeUndefined();
      }
    }
    if (process.env.EXPORT_OPENAPI === '1')
      require('fs').writeFileSync(
        path.join(process.cwd(), 'docs', 'openapi.json'),
        JSON.stringify(spec, null, 2) + '\n',
      );
  });

  it('scores quizzes, enforces enrollment and persists lesson progress', async () => {
    const course = await model('Course').create({
      name: 'Test Course',
      status: 'published',
      modules: [
        {
          name: 'Basics',
          lessons: [
            {
              name: 'Equation',
              quizzes: [{ question: '2+2?', options: ['4', '5'], answer: '4' }],
            },
          ],
        },
      ],
    });
    const lesson = course.modules[0].lessons[0];
    const quiz = lesson.quizzes[0];
    const base = '/api/v1/course/' + course._id;
    await api()
      .post(base + '/lesson/' + lesson._id + '/quiz/submit')
      .set('Authorization', auth(bookkeeperToken))
      .send({ answers: [{ quizId: String(quiz._id), answer: '4' }] })
      .expect(403);
    await api()
      .post(base + '/enroll')
      .set('Authorization', auth(bookkeeperToken))
      .expect(201);
    const list = await api()
      .get('/api/v1/course?page=1&limit=10')
      .set('Authorization', auth(bookkeeperToken))
      .expect(200);
    expect(list.body.meta.total).toBe(1);
    expect(list.body.data[0]).not.toHaveProperty('modules');
    const detail = await api()
      .get(base)
      .set('Authorization', auth(bookkeeperToken))
      .expect(200);
    expect(
      detail.body.data.modules[0].lessons[0].quizzes[0],
    ).not.toHaveProperty('answer');
    await api()
      .post(base + '/lesson/' + lesson._id + '/complete')
      .set('Authorization', auth(bookkeeperToken))
      .expect(400);
    const result = await api()
      .post(base + '/lesson/' + lesson._id + '/quiz/submit')
      .set('Authorization', auth(bookkeeperToken))
      .send({ answers: [{ quizId: String(quiz._id), answer: '4' }] })
      .expect(201);
    expect(result.body.data.score).toBe(100);
    await api()
      .post(base + '/lesson/' + lesson._id + '/complete')
      .set('Authorization', auth(bookkeeperToken))
      .expect(201);
    const progress = await api()
      .get(base + '/progress')
      .set('Authorization', auth(bookkeeperToken))
      .expect(200);
    expect(progress.body.data.percentage).toBe(100);
    const assignment = await model('AssignmentSubmission').create({
      userId: bookkeeperId,
      courseId: course._id,
      lessonId: lesson._id,
      file: 'https://example.com/test-assignment.pdf',
    });
    const reviewPath =
      '/api/v1/course/admin/assignments/' + assignment._id + '/review';
    await api()
      .patch(reviewPath)
      .set('Authorization', auth(bookkeeperToken))
      .send({ score: 90, feedback: 'Reviewed' })
      .expect(403);
    await api()
      .patch(reviewPath)
      .set('Authorization', auth(adminToken))
      .send({ score: 101 })
      .expect(400);
    await api()
      .patch(reviewPath)
      .set('Authorization', auth(adminToken))
      .send({ score: 90, feedback: 'Reviewed' })
      .expect(200);
    const submissions = await api()
      .get(base + '/submissions/me')
      .set('Authorization', auth(bookkeeperToken))
      .expect(200);
    expect(submissions.body.data[0]).toMatchObject({
      status: 'reviewed',
      score: 90,
      feedback: 'Reviewed',
    });
    const dashboard = await api()
      .get('/api/v1/dashboard/me')
      .set('Authorization', auth(bookkeeperToken))
      .expect(200);
    expect(JSON.stringify(dashboard.body.data.training)).not.toContain('2+2?');
  });
  it('supports private platform support, replies and read cursors', async () => {
    await api()
      .post('/api/v1/support/me')
      .set('Authorization', auth(businessToken))
      .send({ text: 'Help please' })
      .expect(201);
    const reply = await api()
      .post('/api/v1/support/admin/' + businessId)
      .set('Authorization', auth(adminToken))
      .send({ text: 'We can help' })
      .expect(201);
    const unread = await api()
      .get('/api/v1/support/me/unread')
      .set('Authorization', auth(businessToken))
      .expect(200);
    expect(unread.body.data.unreadCount).toBe(1);
    await api()
      .patch('/api/v1/support/me/read')
      .set('Authorization', auth(businessToken))
      .send({ through: reply.body.data._id })
      .expect(200);
    const other = await api()
      .get('/api/v1/support/me')
      .set('Authorization', auth(bookkeeperToken))
      .expect(200);
    expect(other.body.data).toEqual([]);
  });
  it('shares one support store between legacy engagement routes and /support', async () => {
    // Regression: both modules used to register different `SupportMessage` schemas.
    await api()
      .post('/api/v1/engagement/support/messages')
      .set('Authorization', auth(bookkeeperToken))
      .send({ text: 'Legacy route question' })
      .expect(201);
    const adminView = await api()
      .get('/api/v1/support/admin/' + bookkeeperId)
      .set('Authorization', auth(adminToken))
      .expect(200);
    expect(adminView.body.data[0]).toMatchObject({
      text: 'Legacy route question',
      fromAdmin: false,
    });
    await api()
      .post('/api/v1/engagement/support/messages?userId=' + bookkeeperId)
      .set('Authorization', auth(adminToken))
      .send({ text: 'Legacy route answer' })
      .expect(201);
    const unread = await api()
      .get('/api/v1/support/me/unread')
      .set('Authorization', auth(bookkeeperToken))
      .expect(200);
    expect(unread.body.data.unreadCount).toBe(1);
    const legacyThread = await api()
      .get('/api/v1/engagement/support/messages')
      .set('Authorization', auth(bookkeeperToken))
      .expect(200);
    expect(legacyThread.body.data.map((m: any) => m.text)).toEqual([
      'Legacy route answer',
      'Legacy route question',
    ]);
  });
  it('hides contact fields from public marketplace search and supports skill filters', async () => {
    // Self-contained approved profile; `firstName=Filtera` scopes every query to it.
    const owner = await model('User').create({
      firstName: 'Filtera',
      lastName: 'Test',
      email: 'filters@example.com',
      password: 'Integration123!',
      role: 'bookkeeper',
    });
    await model('Bookkeeper').create({
      userId: owner._id,
      firstName: 'Filtera',
      lastName: 'Test',
      email: 'filters@example.com',
      status: 'approved',
      xero: 'Advanced',
      gusto: 'None',
      skills: ['Payroll'],
      industryExperience: 'Finance, Healthcare',
    });
    const total = async (query: string, token?: string) => {
      const req = api().get('/api/v1/bookkeeper' + query);
      if (token) req.set('Authorization', auth(token));
      return (await req.expect(200)).body.meta.total;
    };
    const mine = '?firstName=Filtera';
    expect(await total(mine)).toBe(1);
    // Private contact data can't be probed through search or filters by the public…
    expect(await total('?searchTerm=filters@example.com')).toBe(0);
    expect(await total(mine + '&email=nobody@example.com')).toBe(1);
    // …but admins can still search by it.
    expect(await total('?searchTerm=filters@example.com', adminToken)).toBe(1);
    expect(await total(mine + '&software=xero')).toBe(1);
    expect(await total(mine + '&software=gusto')).toBe(0);
    expect(await total(mine + '&skill=payroll')).toBe(1);
    expect(await total(mine + '&industry=healthcare&skill=payroll')).toBe(1);
    expect(await total(mine + '&industry=retail')).toBe(0);
    await api().get('/api/v1/bookkeeper?software=oracle').expect(400);
    // Certification title + minimum experience filters.
    await model('Bookkeeper').updateOne(
      { email: 'filters@example.com' },
      {
        $set: {
          yearsOfExperience: 6,
          certifications: [{ title: 'Xero Certified Advisor', year: 2021 }],
        },
      },
    );
    expect(await total(mine + '&certification=xero')).toBe(1);
    expect(await total(mine + '&certification=quickbooks')).toBe(0);
    expect(await total(mine + '&minExperience=5')).toBe(1);
    expect(await total(mine + '&minExperience=8')).toBe(0);
    // Public sort is limited to non-private fields: sorting by email must not
    // change the order (it falls back to createdAt) and can't probe contacts.
    const byEmail = await api()
      .get('/api/v1/bookkeeper?sortBy=email&sortOrder=asc')
      .expect(200);
    const byDefault = await api()
      .get('/api/v1/bookkeeper?sortOrder=asc')
      .expect(200);
    expect(byEmail.body.data.map((b: any) => b._id)).toEqual(
      byDefault.body.data.map((b: any) => b._id),
    );
    await api()
      .get('/api/v1/bookkeeper?sortBy=hourlyRate&sortOrder=desc')
      .expect(200);
  });
  it('enforces contract order and payment-gated messaging with a simulated verified payment', async () => {
    const business = await model('Businesswoner').create({
      userId: businessId,
      status: 'approved',
    });
    const bookkeeper = await model('Bookkeeper').findOne({
      userId: bookkeeperId,
    });
    const req = await model('Request').create({
      businessId: business._id,
      bookkeeperId: bookkeeper._id,
      status: 'accepted',
    });
    const meeting = await model('MeetingSchedule').create({
      requestId: req._id,
      businessId: business._id,
      bookkeeperId: bookkeeper._id,
      status: 'completed',
      completedAt: new Date(),
      date: '2026-11-12',
      time: '12:00',
      meetingLink: 'https://example.com/meeting',
    });
    const response = await api()
      .post('/api/v1/engagement')
      .set('Authorization', auth(adminToken))
      .send({
        meetingId: String(meeting._id),
        projectTitle: 'Books',
        projectDetails: 'Monthly accounts',
        contractText: 'Agreed terms',
        projectValue: 1000,
        businessAgreed: true,
        bookkeeperAgreed: true,
      })
      .expect(201);
    const id = response.body.data._id;
    expect(response.body.data.platformFeeCents).toBe(10000);
    const base = '/api/v1/engagement/' + id;
    await api()
      .get(base + '/contacts')
      .set('Authorization', auth(businessToken))
      .expect(403);
    await api()
      .post(base + '/sign')
      .set('Authorization', auth(businessToken))
      .send({ signature: 'Business', accepted: true })
      .expect(409);
    await api()
      .post(base + '/sign')
      .set('Authorization', auth(bookkeeperToken))
      .send({ signature: 'Bookkeeper', accepted: true })
      .expect(201);
    await api()
      .post(base + '/sign')
      .set('Authorization', auth(businessToken))
      .send({ signature: 'Business', accepted: true })
      .expect(201);
    await api()
      .post(base + '/messages')
      .set('Authorization', auth(businessToken))
      .send({ text: 'Locked' })
      .expect(403);
    await api()
      .post(base + '/payment')
      .set('Authorization', auth(businessToken))
      .expect(503);
    // Test the existing webhook handler's business rule without contacting Stripe.
    await model('Engagement').updateOne(
      { _id: id },
      { $set: { stripePaymentIntentId: 'pi_test_fixture' } },
    );
    const {
      EngagementService,
    } = require('../src/app/module/engagement/engagement.service');
    const service = app.get<any>(EngagementService);
    const intent = {
      id: 'pi_test_fixture',
      status: 'succeeded',
      amount: 10000,
      amount_received: 10000,
      currency: 'usd',
      metadata: { engagementId: id, businessId, paymentType: 'platform_fee' },
    };
    await service.confirmPayment(intent);
    await service.confirmPayment(intent); // duplicate event is idempotent
    const message = await api()
      .post(base + '/messages')
      .set('Authorization', auth(businessToken))
      .send({ text: 'Accounts ready' })
      .expect(201);
    expect(await model('Engagement').findById(id).lean()).toMatchObject({
      status: 'active',
      paymentStatus: 'paid',
      contactUnlocked: true,
    });
    expect(String((await model('Engagement').findById(id)).bookkeeperId)).toBe(
      bookkeeperId,
    );
    expect(
      await service.inbox({ id: bookkeeperId, role: 'bookkeeper' }),
    ).toHaveLength(1);
    const inbox = await api()
      .get('/api/v1/engagement/inbox/me')
      .set('Authorization', auth(bookkeeperToken))
      .expect(200);
    expect(inbox.body).toMatchObject({ data: [{ unreadCount: 1 }] });
    await api()
      .patch(base + '/messages/read')
      .set('Authorization', auth(bookkeeperToken))
      .send({ through: message.body.data._id })
      .expect(200);
    await api()
      .patch(base + '/complete')
      .set('Authorization', auth(businessToken))
      .expect(200);
  });

  it('turns lifecycle events into scoped notifications (workflow automation)', async () => {
    // Listeners run asynchronously after the emitting request; poll briefly.
    const typesFor = async (token: string) => {
      const res = await api()
        .get('/api/v1/notifications?limit=50')
        .set('Authorization', auth(token))
        .expect(200);
      return res.body as {
        data: Array<{ _id: string; type: string; readAt?: string }>;
        meta: { unread: number };
      };
    };
    let business = await typesFor(businessToken);
    for (
      let i = 0;
      i < 20 && !business.data.some((n) => n.type === 'engagement.completed');
      i++
    ) {
      await new Promise((r) => setTimeout(r, 100));
      business = await typesFor(businessToken);
    }
    const businessTypes = business.data.map((n) => n.type);
    expect(businessTypes).toEqual(
      expect.arrayContaining([
        'engagement.created',
        'engagement.signed',
        'engagement.payment_succeeded',
        'engagement.completed',
      ]),
    );
    // The duplicate Stripe webhook in the previous test must not notify twice.
    expect(
      businessTypes.filter((t) => t === 'engagement.payment_succeeded'),
    ).toHaveLength(1);
    const bookkeeper = await typesFor(bookkeeperToken);
    expect(bookkeeper.data.map((n) => n.type)).toEqual(
      expect.arrayContaining([
        'engagement.created',
        'engagement.payment_succeeded',
        'engagement.completed',
      ]),
    );
    // Admins are told about actionable workflow steps.
    const admin = await typesFor(adminToken);
    expect(admin.data.map((n) => n.type)).toContain(
      'engagement.payment_succeeded',
    );

    // Users can only mark their own notifications.
    const target = business.data[0];
    const foreign = await api()
      .patch(`/api/v1/notifications/${target._id}/read`)
      .set('Authorization', auth(bookkeeperToken))
      .expect(200);
    expect(foreign.body.data.markedRead).toBe(0);
    await api()
      .patch(`/api/v1/notifications/${target._id}/read`)
      .set('Authorization', auth(businessToken))
      .expect(200);
    const count = await api()
      .get('/api/v1/notifications/unread-count')
      .set('Authorization', auth(businessToken))
      .expect(200);
    expect(count.body.data.unreadCount).toBe(business.meta.unread - 1);
    await api()
      .patch('/api/v1/notifications/read-all')
      .set('Authorization', auth(businessToken))
      .expect(200);
    const after = await typesFor(businessToken);
    expect(after.meta.unread).toBe(0);
    await api().get('/api/v1/notifications').expect(401);
  });

  it('sends each scheduled reminder exactly once', async () => {
    // Deferred like AppModule: config must load after MONGO_URI is set in beforeAll.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const {
      ReminderScheduler,
    } = require('../src/app/module/notification/reminder.scheduler');
    const scheduler = app.get<any>(ReminderScheduler);
    const now = new Date('2030-03-10T09:00:00Z');
    // Self-contained: reuse the participants' profiles, inserting raw ones if
    // earlier tests didn't create them (the scheduler only needs `userId`).
    const profileFor = async (name: string, userId: string) => {
      const existing = await model(name).findOne({ userId });
      if (existing) return existing;
      const { insertedId } = await model(name).collection.insertOne({
        userId: new Types.ObjectId(userId),
      });
      return { _id: insertedId };
    };
    const bookkeeperProfile = await profileFor('Bookkeeper', bookkeeperId);
    const businessProfile = await profileFor('Businesswoner', businessId);
    const meeting = await model('MeetingSchedule').create({
      requestId: new Types.ObjectId(),
      bookkeeperId: bookkeeperProfile._id,
      businessId: businessProfile._id,
      date: '2030-03-11',
      time: '10:00 AM',
      meetingLink: 'https://meet.example.com/x',
      status: 'scheduled',
    });
    const stale = await model('Engagement').create({
      meetingId: new Types.ObjectId(),
      requestId: new Types.ObjectId(),
      businessId,
      bookkeeperId,
      createdBy: businessId,
      projectTitle: 'Reminder project',
      projectDetails: 'Details',
      contractText: 'Contract',
      projectValueCents: 50000,
      platformFeeCents: 5000,
      businessAgreed: true,
      bookkeeperAgreed: true,
      status: 'contacted',
    });
    // Make the contract look 3 days old without touching updatedAt via Mongoose.
    await model('Engagement').collection.updateOne(
      { _id: stale._id },
      { $set: { updatedAt: new Date('2030-03-07T09:00:00Z') } },
    );

    const first = await scheduler.run(now);
    expect(first).toBe(2); // meeting "tomorrow" + bookkeeper signature nudge
    expect(await scheduler.run(now)).toBe(0); // idempotent
    expect(
      (await model('MeetingSchedule').findById(meeting._id)).remindersSent,
    ).toEqual(['day_before']);
    expect(
      (await model('Engagement').findById(stale._id)).remindersSent,
    ).toEqual(['sign:contacted']);
    const reminders = await model('Notification')
      .find({ type: { $in: ['meeting.reminder', 'engagement.sign_reminder'] } })
      .lean();
    // Meeting: both parties; signature: only the bookkeeper (signs first).
    expect(reminders.map((n: any) => String(n.userId)).sort()).toEqual(
      [businessId, bookkeeperId, bookkeeperId].sort(),
    );
  });

  it('consumes OTP and reset proof once with real password hashing', async () => {
    await model('User').updateOne(
      { _id: bookkeeperId },
      {
        $set: {
          otp: createHash('sha256').update('123456').digest('hex'),
          otpExpiry: new Date(Date.now() + 60000),
          otpAttempts: 0,
        },
      },
    );
    const verified = await api()
      .post('/api/v1/auth/verify')
      .send({ email: 'bookkeeper@example.com', otp: '123456' })
      .expect(200);
    const resetToken = verified.body.data.resetToken;
    expect(resetToken).toHaveLength(64);
    await api()
      .post('/api/v1/auth/verify')
      .send({ email: 'bookkeeper@example.com', otp: '123456' })
      .expect(400);
    const payload = {
      email: 'bookkeeper@example.com',
      newPassword: 'ResetPassword123!',
      resetToken,
    };
    await api().post('/api/v1/auth/reset-password').send(payload).expect(200);
    await api().post('/api/v1/auth/reset-password').send(payload).expect(400);
    await api()
      .get('/api/v1/user/profile')
      .set('Authorization', auth(bookkeeperToken))
      .expect(401);
    await api()
      .post('/api/v1/auth/login')
      .send({ email: 'bookkeeper@example.com', password: 'ResetPassword123!' })
      .expect(200);
  });

  it('invalidates existing access tokens after changing password', async () => {
    await api()
      .post('/api/v1/auth/change-password')
      .set('Authorization', auth(businessToken))
      .send({ oldPassword: 'Integration123!', newPassword: 'Changed123!' })
      .expect(200);
    await api()
      .get('/api/v1/user/profile')
      .set('Authorization', auth(businessToken))
      .expect(401);
    await api()
      .post('/api/v1/auth/login')
      .send({ email: 'business@example.com', password: 'Changed123!' })
      .expect(200);
  });
});
