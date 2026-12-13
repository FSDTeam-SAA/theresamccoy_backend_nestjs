# ADR-0004: DocuSign embedded signing behind a feature flag, typed signature as fallback

**Status:** Accepted
**Date:** 2026-12-13
**Deciders:** Project owner; client supplies DocuSign credentials

## Context
Both proposal journeys include "Digital Contract (DocuSign)". Engagements are signed today with a typed full name
plus an "I accept" box. That has no audit trail: no IP address, user agent or signed document. DocuSign credentials
(integration key, user ID, account ID, RSA private key, Connect HMAC key) are not available yet.

## Decision
- A new `module/docusign` using the JWT grant. It renders the contract to PDF (pdfkit, as certificates do) and creates
  an envelope with two signers in order: bookkeeper, then business. Each signer uses embedded signing (recipient
  view URL), so they never leave the portal.
- A DocuSign Connect webhook (HMAC-verified) records each signature, moves the engagement through the same state
  machine, emits `engagement.signed`, and stores the signed PDF and the certificate of completion in the engagement's
  document vault.
- `DOCUSIGN_ENABLED=false` (default) keeps the typed signature. It now also records IP address, user agent and
  timestamp as an audit trail. Frontends ask the API which mode is on.

## Options Considered

### Option A: Embedded signing, flag-gated (chosen)
| Dimension | Assessment |
|---|---|
| Complexity | Medium |
| Cost | DocuSign plan (client) |
| Scalability | Fine |
| Team familiarity | Medium |

**Pros:** delivers the promised feature; no blocking on keys; no regression while keys are missing.
**Cons:** two signing paths to maintain.

### Option B: Remote (email) signing
**Pros:** simpler; no return URL handling. **Cons:** users leave the platform; status only through the webhook.

### Option C: Wait for keys
**Cons:** blocks the phase; nothing to test against when keys arrive.

## Trade-off Analysis
Building against a mocked SDK now, with the flag off, lets the live switch be a configuration change plus one sandbox
test run.

## Consequences
- Easier: legally stronger contracts; signed PDFs are kept in the vault automatically.
- Harder: the webhook must be reachable over HTTPS; state changes now come from two sources (API + webhook), so
  updates must be idempotent.
- Revisit: retire the typed fallback after DocuSign has run in production for a while.

## Action Items
1. [ ] Module, envelope creation, recipient view, Connect webhook + tests (mocked SDK).
2. [ ] Audit trail on typed signatures.
3. [ ] Frontends: "Sign with DocuSign" when enabled.
4. [ ] Live sandbox run once the client supplies the keys.
