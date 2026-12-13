# ADR-0001: Keep NestJS + MongoDB and Claude instead of the proposal's Express/Postgres/OpenAI

**Status:** Accepted (client sign-off pending)
**Date:** 2026-12-13
**Deciders:** Project owner; client (Theresa McCoy) to acknowledge

## Context
The proposal's technology stack (page 7) lists Express.js, PostgreSQL with Prisma, and OpenAI.
Its ownership list promises a "PostgreSQL database schema". The platform that exists today is
NestJS 11 with MongoDB (Mongoose), and the AI service (`theresamccoy_ai`) is FastAPI calling Claude.
Every module, test and frontend integration (P0–P6) is built on that stack.

## Decision
Keep NestJS + MongoDB for the backend and Claude for every AI feature, including matching.
Record the deviation and get the client to acknowledge it before handover.

## Options Considered

### Option A: Keep the current stack
| Dimension | Assessment |
|---|---|
| Complexity | Low: no migration |
| Cost | None beyond current work |
| Scalability | MongoDB Atlas scales well beyond this platform's load |
| Team familiarity | High: all modules are already written for it |

**Pros:** no rewrite risk; existing tests and verified flows stay valid; one AI provider.
**Cons:** differs from the proposal text, so the client must acknowledge it.

### Option B: Migrate to Express + Postgres/Prisma + OpenAI
| Dimension | Assessment |
|---|---|
| Complexity | High: rewrite of 30+ modules and data migration |
| Cost | Weeks of rework with no user-visible gain |
| Scalability | Similar |
| Team familiarity | Lower for this codebase |

**Pros:** matches the proposal wording.
**Cons:** throws away verified work; re-opens every bug already fixed; two AI providers if only matching moved.

## Trade-off Analysis
The proposal's goals (RBAC, validation, injection safety, indexes, backups) are stack-neutral and are
met on the current stack. A rewrite buys literal compliance at the cost of the whole schedule.

## Consequences
- Easier: all remaining work builds on tested code.
- Harder: the "PostgreSQL schema" handover item becomes "MongoDB schema (Mongoose entities) + indexes".
- Revisit: none expected.

## Action Items
1. [ ] List this deviation in the handover document and get the client to acknowledge it.
2. [ ] Ship the schema documentation as Mongoose entity reference + index list.
