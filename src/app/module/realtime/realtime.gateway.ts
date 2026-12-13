import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectModel } from '@nestjs/mongoose';
import {
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Model } from 'mongoose';
import type { Server, Socket } from 'socket.io';
import config from '../../config';
import type { JwtPayload } from '../../middlewares/auth.guard';
import { User, UserDocument } from '../user/entities/user.entity';
import { RealtimeService, rooms } from './realtime.service';

/** Most simultaneous browsers/tabs one user may keep connected. */
export const MAX_SOCKETS_PER_USER = 10;
/** Reconnects before the token's expiry get a fresh token from the client. */
const EXPIRY_SAFETY_MS = 1000;

const allowedOrigins = () =>
  config.corsOrigin === '*'
    ? true
    : config.corsOrigin.split(',').map((origin) => origin.trim());

/**
 * Real-time push (ADR-0005). Clients connect with their access token in the
 * handshake (`io(url, { auth: { token } })`) and are placed in their own user
 * room (and `admins` for admins). The server only pushes; it accepts no events
 * from clients.
 */
@WebSocketGateway({
  cors: { origin: allowedOrigins(), credentials: true },
  // A client must not be able to send large frames at an endpoint that ignores them.
  maxHttpBufferSize: 1024,
})
export class RealtimeGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect
{
  private readonly logger = new Logger(RealtimeGateway.name);
  private readonly expiry = new Map<string, NodeJS.Timeout>();

  @WebSocketServer() server!: Server;

  constructor(
    private readonly jwt: JwtService,
    @InjectModel(User.name) private readonly users: Model<UserDocument>,
    private readonly realtime: RealtimeService,
  ) {}

  afterInit(server: Server) {
    this.realtime.attach(server);
  }

  async handleConnection(socket: Socket) {
    const user = await this.authenticate(socket).catch(() => null);
    if (!user) {
      socket.emit('unauthorized');
      socket.disconnect(true);
      return;
    }

    const room = rooms.user(user.id);
    const open = await this.server.in(room).fetchSockets();
    if (open.length >= MAX_SOCKETS_PER_USER) {
      socket.emit('too_many_connections');
      socket.disconnect(true);
      return;
    }

    await socket.join(room);
    if (user.role === 'admin') await socket.join(rooms.admins);

    // Don't outlive the access token: the client reconnects with a fresh one.
    if (user.exp) {
      const ms = user.exp * 1000 - Date.now() - EXPIRY_SAFETY_MS;
      this.expiry.set(
        socket.id,
        setTimeout(() => socket.disconnect(true), Math.max(ms, 0)),
      );
    }
  }

  handleDisconnect(socket: Socket) {
    const timer = this.expiry.get(socket.id);
    if (timer) clearTimeout(timer);
    this.expiry.delete(socket.id);
  }

  /** Same checks as AuthGuard: valid signature, active user, current token version. */
  private async authenticate(socket: Socket): Promise<JwtPayload | null> {
    const token = socket.handshake.auth?.token;
    if (typeof token !== 'string' || !token || token.length > 4096) return null;
    const decoded = this.jwt.verify<JwtPayload>(token, {
      secret: config.jwt.accessTokenSecret,
    });
    const user = await this.users.findById(decoded.id);
    if (
      !user ||
      user.status !== 'active' ||
      (decoded.tokenVersion ?? 0) !== (user.tokenVersion ?? 0)
    ) {
      this.logger.debug(`Socket refused for user ${String(decoded.id)}`);
      return null;
    }
    return { ...decoded, role: user.role, email: user.email };
  }
}
