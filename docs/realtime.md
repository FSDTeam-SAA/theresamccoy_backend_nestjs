# Real-time updates

The API pushes small signals over Socket.IO so screens refresh without polling. The socket is
**push-only**: it accepts no events from clients, and all reads/writes stay on the REST endpoints
(see `docs/adr/0005-realtime-messaging-socketio.md`).

## Connect
```ts
import { io } from "socket.io-client";
const socket = io(API_ORIGIN, {            // origin only, no /api/v1
  auth: { token: accessToken },            // the same access token as REST
  transports: ["websocket"],
});
```
- Allowed origins follow `CORS_ORIGIN`.
- The server disconnects when the token expires; reconnect with a fresh token.
- `unauthorized` is emitted before a refused connection closes; `too_many_connections` when the user
  already has 10 open sockets.

## Events (server → client)
| Event | Who gets it | Payload | Do |
|---|---|---|---|
| `notification` | the notification's owner | the notification document | add to the bell, bump unread count |
| `message` | both participants of an engagement | `{ engagementId }` | refetch that thread / the inbox |
| `support` | the user (admin wrote) or all admins (user wrote) | `{ userId }` | refetch the support thread / inbox |
| `engagement` | both participants | `{ engagementId, kind }` where `kind` is `engagement.created \| signed \| declined \| payment_succeeded \| completed` | refetch the contract / project |

## Messages with files
1. `POST /documents` (multipart, field `file`, body `engagementId`) → returns the document `_id`.
2. `POST /engagement/:id/messages` `{ text?, attachments?: [documentId, …] }` (≤ 5; text may be empty when
   files are attached). Files must be filed under the same engagement.
3. `GET /engagement/:id/messages?before=<oldest message id>` returns 50 messages, newest first. Each message has
   `attachments: [{ _id, title, originalName, mime, size }]`; download with `GET /documents/:id/download`.

## Running more than one API instance
Rooms live in one process. Behind several instances, add `@socket.io/redis-adapter` (ElastiCache) and enable
sticky sessions on the load balancer (ADR-0006).
