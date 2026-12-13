# Architecture Decision Records

The decisions that close the gaps between the build and the client proposal
("The Bookkeepers Marketplace Platform", July 2026). Each record states the context,
the options weighed, and what we chose.

| ADR | Title | Status |
|---|---|---|
| [0001](0001-keep-nestjs-mongodb-and-claude.md) | Keep NestJS + MongoDB and Claude instead of the proposal's Express/Postgres/OpenAI | Accepted (client sign-off pending) |
| [0002](0002-ai-service-authentication.md) | Authenticate backend → AI service calls with a shared key | Accepted |
| [0003](0003-ai-matching-prefilter-and-rerank.md) | AI matching: rule pre-filter in the backend, Claude rerank in the AI service | Accepted |
| [0004](0004-docusign-behind-feature-flag.md) | DocuSign embedded signing behind a feature flag, typed signature as fallback | Accepted |
| [0005](0005-realtime-messaging-socketio.md) | Real-time messaging over a Socket.IO gateway driven by domain events | Accepted |
| [0006](0006-aws-deployment-topology.md) | AWS deployment topology | Proposed |

New records: copy the format of an existing one and take the next number.
