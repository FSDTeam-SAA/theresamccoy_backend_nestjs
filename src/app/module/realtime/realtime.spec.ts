import { INestApplication } from '@nestjs/common';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { io, type Socket as ClientSocket } from 'socket.io-client';
import { Types } from 'mongoose';
import config from '../../config';
import { DomainEvents } from '../../events/domain-events';
import { NOTIFICATION_CREATED } from '../notification/notification.service';
import { User } from '../user/entities/user.entity';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { MAX_SOCKETS_PER_USER, RealtimeGateway } from './realtime.gateway';
import { RealtimeListener } from './realtime.listener';
import { RealtimeService } from './realtime.service';

const SECRET = 'test-access-secret';
const aliceId = new Types.ObjectId().toString();
const bobId = new Types.ObjectId().toString();
const adminId = new Types.ObjectId().toString();

const users: Record<string, Record<string, unknown>> = {
  [aliceId]: {
    _id: aliceId,
    role: 'business',
    status: 'active',
    tokenVersion: 0,
    email: 'a@x.test',
  },
  [bobId]: {
    _id: bobId,
    role: 'bookkeeper',
    status: 'active',
    tokenVersion: 0,
    email: 'b@x.test',
  },
  [adminId]: {
    _id: adminId,
    role: 'admin',
    status: 'active',
    tokenVersion: 0,
    email: 'c@x.test',
  },
};

describe('realtime gateway', () => {
  let app: INestApplication;
  let url: string;
  let jwt: JwtService;
  let events: EventEmitter2;
  const sockets: ClientSocket[] = [];
  const original = config.jwt.accessTokenSecret;

  beforeAll(async () => {
    config.jwt.accessTokenSecret = SECRET;
    const moduleRef = await Test.createTestingModule({
      imports: [EventEmitterModule.forRoot()],
      providers: [
        RealtimeGateway,
        RealtimeListener,
        RealtimeService,
        DomainEvents,
        { provide: JwtService, useValue: new JwtService({}) },
        {
          provide: getModelToken(User.name),
          useValue: {
            findById: (id: string) => Promise.resolve(users[id] ?? null),
          },
        },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.listen(0);
    url = await app.getUrl();
    jwt = moduleRef.get(JwtService);
    events = moduleRef.get(EventEmitter2);
  });

  afterEach(() => {
    sockets.splice(0).forEach((s) => s.close());
  });

  afterAll(async () => {
    config.jwt.accessTokenSecret = original;
    await app.close();
  });

  const token = (
    id: string,
    extra: Record<string, unknown> = {},
    expiresIn: number | string = 300,
  ) =>
    jwt.sign(
      { id, tokenVersion: 0, ...extra },
      { secret: SECRET, expiresIn: expiresIn as number },
    );

  function connect(auth: unknown) {
    const socket = io(url, {
      auth: auth as never,
      transports: ['websocket'],
      reconnection: false,
    });
    sockets.push(socket);
    return socket;
  }

  const once = <T>(socket: ClientSocket, event: string) =>
    new Promise<T>((resolve) => socket.once(event, resolve));
  const connected = (socket: ClientSocket) => once<void>(socket, 'connect');
  const settled = (ms = 150) => new Promise((r) => setTimeout(r, ms));

  it('refuses a missing, invalid or foreign-secret token', async () => {
    for (const auth of [
      undefined,
      { token: '' },
      { token: 'not-a-jwt' },
      {
        token: jwt.sign(
          { id: aliceId, tokenVersion: 0 },
          { secret: 'other-secret' },
        ),
      },
    ]) {
      const socket = connect(auth);
      const refused = once(socket, 'unauthorized');
      await expect(refused).resolves.toBeUndefined();
      await settled(50);
      expect(socket.connected).toBe(false);
    }
  });

  it('refuses a suspended user and a revoked token version', async () => {
    users[bobId].status = 'suspended';
    const suspended = connect({ token: token(bobId) });
    await once(suspended, 'unauthorized');
    users[bobId].status = 'active';

    users[bobId].tokenVersion = 1;
    const revoked = connect({ token: token(bobId) });
    await once(revoked, 'unauthorized');
    users[bobId].tokenVersion = 0;
  });

  it('pushes a notification only to its owner', async () => {
    const alice = connect({ token: token(aliceId) });
    const bob = connect({ token: token(bobId) });
    await Promise.all([connected(alice), connected(bob)]);
    await settled();
    const aliceGot = once<{ title: string }>(alice, 'notification');
    const bobGot = jest.fn();
    bob.on('notification', bobGot);

    events.emit(NOTIFICATION_CREATED, {
      userId: aliceId,
      title: 'Hello',
      type: 'x',
    });

    await expect(aliceGot).resolves.toMatchObject({ title: 'Hello' });
    await settled();
    expect(bobGot).not.toHaveBeenCalled();
  });

  it('signals both participants of a new engagement message, and nobody else', async () => {
    const alice = connect({ token: token(aliceId) });
    const bob = connect({ token: token(bobId) });
    const admin = connect({ token: token(adminId) });
    await Promise.all([connected(alice), connected(bob), connected(admin)]);
    await settled();
    const bobGot = once<{ engagementId: string }>(bob, 'message');
    const aliceGot = once<{ engagementId: string }>(alice, 'message');
    const adminGot = jest.fn();
    admin.on('message', adminGot);

    events.emit('engagement.message_sent', {
      engagementId: 'eng1',
      senderId: aliceId,
      recipientId: bobId,
    });

    await expect(bobGot).resolves.toEqual({ engagementId: 'eng1' });
    await expect(aliceGot).resolves.toEqual({ engagementId: 'eng1' });
    await settled();
    expect(adminGot).not.toHaveBeenCalled();
  });

  it('routes support messages to the user, or to admins when the user wrote', async () => {
    const alice = connect({ token: token(aliceId) });
    const admin = connect({ token: token(adminId) });
    await Promise.all([connected(alice), connected(admin)]);
    await settled();

    const toAlice = once<{ userId: string }>(alice, 'support');
    events.emit('support.message_sent', { userId: aliceId, fromAdmin: true });
    await expect(toAlice).resolves.toEqual({ userId: aliceId });

    const toAdmin = once<{ userId: string }>(admin, 'support');
    const aliceExtra = jest.fn();
    alice.on('support', aliceExtra);
    events.emit('support.message_sent', { userId: aliceId, fromAdmin: false });
    await expect(toAdmin).resolves.toEqual({ userId: aliceId });
    await settled();
    expect(aliceExtra).not.toHaveBeenCalled();
  });

  it('tells both parties when a contract changes', async () => {
    const alice = connect({ token: token(aliceId) });
    const bob = connect({ token: token(bobId) });
    await Promise.all([connected(alice), connected(bob)]);
    await settled();
    const a = once<{ kind: string }>(alice, 'engagement');
    const b = once<{ kind: string }>(bob, 'engagement');

    events.emit('engagement.signed', {
      engagementId: 'eng1',
      businessUserId: aliceId,
      bookkeeperUserId: bobId,
      signerRole: 'bookkeeper',
      status: 'bookkeeper_signed',
    });

    await expect(a).resolves.toEqual({
      engagementId: 'eng1',
      kind: 'engagement.signed',
    });
    await expect(b).resolves.toEqual({
      engagementId: 'eng1',
      kind: 'engagement.signed',
    });
  });

  it('accepts no events from clients', async () => {
    const alice = connect({ token: token(aliceId) });
    await connected(alice);
    const spy = jest.spyOn(events, 'emit');
    alice.emit('message', { engagementId: 'x' });
    alice.emit('join', 'user:' + bobId);
    await settled();
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it('disconnects a socket when its access token expires', async () => {
    const alice = connect({ token: token(aliceId, {}, 2) });
    await connected(alice);
    const closed = once(alice, 'disconnect');
    await expect(closed).resolves.toBeDefined();
  }, 8000);

  it('caps simultaneous connections per user', async () => {
    const open: ClientSocket[] = [];
    for (let i = 0; i < MAX_SOCKETS_PER_USER; i++) {
      const s = connect({ token: token(bobId) });
      await connected(s);
      open.push(s);
    }
    const extra = connect({ token: token(bobId) });
    await expect(once(extra, 'too_many_connections')).resolves.toBeUndefined();
  }, 15000);
});
