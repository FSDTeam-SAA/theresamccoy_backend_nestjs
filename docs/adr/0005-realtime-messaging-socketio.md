# ADR-0005: Real-time messaging over a Socket.IO gateway driven by domain events

**Status:** Accepted (implemented)
**Date:** 2026-12-13
**Deciders:** Project owner

## Context
The proposal promises "real-time chat, file sharing, video calls, alerts". Messages are REST-only today: threads poll
every 5 s and the inbox every 30 s. Messages are text only, and a thread shows only its latest 50. The backend
already emits `engagement.message_sent`, `support.message_sent` and notification events through `@nestjs/event-emitter`.
Video calls stay as manually entered meeting links, by the owner's decision.

## Decision
- A Socket.IO gateway (`@nestjs/websockets` + `@nestjs/platform-socket.io`, versions pinned to ones that build in
  this CommonJS project). Clients connect with their access-token JWT in the handshake.
- Rooms: only `user:<id>` and, for admins, `admins`. Events are addressed by user from domain events, so there
  are no client-chosen rooms to authorise.
- The gateway only **listens to existing domain events** and pushes them. Writes still go through the REST endpoints,
  so validation, authorisation and persistence stay in one place.
- Attachments: an engagement message carries `attachments: documentId[]` (max 5) of files already uploaded to that
  engagement through the document vault. Downloads stay API-streamed and re-check access. Platform Support threads
  stay text-only for now (vault access is per engagement or owner, which does not fit admin-to-user files).
- History: cursor pagination with `before=<messageId>`.
- Frontends keep polling as a slow fallback when the socket is disconnected.

## Options Considered

### Option A: Socket.IO gateway on domain events (chosen)
| Dimension | Assessment |
|---|---|
| Complexity | Medium |
| Cost | None |
| Scalability | One instance is fine; multiple instances need the Redis adapter |
| Team familiarity | High in NestJS |

### Option B: Server-Sent Events
**Pros:** simpler, plain HTTP. **Cons:** one-way; separate connection per stream.

### Option C: Hosted service (Pusher/Ably)
**Pros:** no scaling work. **Cons:** monthly cost, another vendor, and data leaves the platform.

## Trade-off Analysis
Pushing only what domain events announce keeps the gateway thin and impossible to use to bypass authorisation.
Socket.IO's reconnection and fallback transports suit users on unreliable connections.

## Consequences
- Easier: instant messages and notification badges; fewer polling requests.
- Harder: the load balancer must allow WebSocket upgrades and sticky sessions; scaling past one backend instance
  needs `@socket.io/redis-adapter` (ElastiCache).
- Revisit: video calls if the client asks for them in a later phase.

## Action Items
1. [ ] Gateway with JWT handshake, room authorisation and event listeners + tests.
2. [ ] Message attachments via the vault; cursor pagination.
3. [ ] Shared `lib/socket.ts` in the bookkeeper, owner and admin apps; polling fallback.

## Implementation notes
- Pushes are signals (`notification`, `message`, `support`, `engagement`); clients refetch over REST.
- The socket closes when the access token expires; clients reconnect with a fresh token. At most 10 sockets per user.
- Verified with a real Socket.IO client in `realtime.spec.ts`.
