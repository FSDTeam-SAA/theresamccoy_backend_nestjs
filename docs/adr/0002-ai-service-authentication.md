# ADR-0002: Authenticate backend → AI service calls with a shared key

**Status:** Accepted
**Date:** 2026-12-13
**Deciders:** Project owner

## Context
The AI service exposed `/api/v1/assessment/evaluate`, `/api/v1/cv/generate` and `/api/v1/cv/refine` on a
public URL with no authentication, and left `/docs` and `/openapi.json` open. Anyone who found the URL could run
paid Claude calls and see the API. It also trusted `X-Forwarded-*` from any address (`--forwarded-allow-ips "*"`).
The only legitimate caller is the NestJS backend.

## Decision
- The backend sends `X-Internal-Key: <AI_SERVICE_API_KEY>` on every call (`module/ai/ai.service.ts`).
- The AI service requires that header on every `/api/v1` route (`core/security.py`, constant-time compare
  against `INTERNAL_API_KEY`).
- With `ENVIRONMENT=production` (the Docker image default) the service **fails closed**: it answers 503 when no key
  is configured, and turns off `/docs`, `/redoc` and `/openapi.json`.
- `/health` is open for load-balancer and Docker health checks.
- Forwarded headers are trusted only from `FORWARDED_ALLOW_IPS` (default `127.0.0.1`).

## Options Considered

### Option A: Shared secret header (chosen)
| Dimension | Assessment |
|---|---|
| Complexity | Low |
| Cost | None |
| Scalability | Fine for a single caller |
| Team familiarity | High: same pattern as the backend's `INTERNAL_API_KEY` for the website |

**Pros:** small change on both sides; works on any network.
**Cons:** a static secret must be rotated by hand.

### Option B: Network isolation only (private subnet / security group)
**Pros:** no code. **Cons:** depends on deployment being right; no defence if the port is ever exposed (it was).

### Option C: mTLS or signed JWTs
**Pros:** strongest. **Cons:** certificate/JWT plumbing is out of proportion for one internal caller.

## Trade-off Analysis
Option A plus network isolation in AWS (ADR-0006) gives defence in depth at almost no cost. mTLS can be layered later
if more callers appear.

## Consequences
- Easier: the AI service can stay on a public URL during migration without being open to abuse.
- Harder: both services must be deployed with the same key; a missing key in production shows up as 503 from the AI
  service, which the backend reports as an AI failure.
- Revisit: rotate the key when staff with access leave; consider mTLS if more callers appear.

## Action Items
1. [x] AI service dependency + tests (`tests/test_security.py`).
2. [x] Backend header + tests (`ai.service.spec.ts`).
3. [ ] Generate a long random key and set it in both production environments.
