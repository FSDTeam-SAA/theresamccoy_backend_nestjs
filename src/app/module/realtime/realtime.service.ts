import { Injectable, Logger } from '@nestjs/common';
import type { Server } from 'socket.io';

/** Socket.IO room names. Everything is addressed by user, never by client input. */
export const rooms = {
  user: (id: string) => `user:${id}`,
  admins: 'admins',
} as const;

/** Events pushed to browsers. Payloads are small signals: clients refetch over REST. */
export type RealtimeEvent =
  'notification' | 'message' | 'support' | 'engagement';

/**
 * Pushes signals to connected browsers (ADR-0005). It has no inbound handlers:
 * all writes, validation and authorisation stay in the REST endpoints, so the
 * socket cannot be used to read or change anything a user may not.
 */
@Injectable()
export class RealtimeService {
  private readonly logger = new Logger(RealtimeService.name);
  private server: Server | null = null;

  attach(server: Server) {
    this.server = server;
  }

  toUsers(
    userIds: (string | undefined | null)[],
    event: RealtimeEvent,
    payload: unknown,
  ) {
    const targets = [...new Set(userIds.filter((id): id is string => !!id))];
    this.emit(targets.map(rooms.user), event, payload);
  }

  toAdmins(event: RealtimeEvent, payload: unknown) {
    this.emit([rooms.admins], event, payload);
  }

  private emit(roomNames: string[], event: RealtimeEvent, payload: unknown) {
    if (!this.server || !roomNames.length) return;
    try {
      this.server.to(roomNames).emit(event, payload);
    } catch (error) {
      // A push failure must never break the request that caused the event.
      this.logger.warn(`Realtime ${event} failed: ${String(error)}`);
    }
  }
}
