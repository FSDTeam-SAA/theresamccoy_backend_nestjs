# ADR-0003: AI matching: rule pre-filter in the backend, Claude rerank in the AI service

**Status:** Accepted
**Date:** 2026-12-13
**Deciders:** Project owner

## Context
The proposal promises an "AI Matching Engine: ML-powered matching, skill gap analysis, scoring" (Phase 3).
Today `match-bookkeepers.service.ts` scores every approved bookkeeper in memory with fixed weights
(industry 25, services 30, software 20, work arrangement 15, engagement type 10). Its loose text matching made
"Full-time" match "Part-time". There is no explanation for a match and no skill-gap output. The AI service already
runs Claude with schema-validated JSON output for CVs and assessments.

## Decision
Two stages:
1. **Pre-filter (backend, deterministic):** fixed weighted rules on normalised values pick the top N (default 20)
   approved bookkeepers.
2. **Rerank (AI service, `POST /api/v1/match/rank`):** Claude receives the business requirements and those N
   candidates. Contact details, rates, names and file URLs are removed first, as `cv_service.py` does. It returns for
   each candidate a 0–100 score, short reasons and skill gaps, validated against a JSON schema.

Results are cached in a `MatchResult` collection keyed by business profile and its `updatedAt`, with a TTL.
If the AI service fails or times out, the owner sees the pre-filter order, so matching never breaks.

## Options Considered

### Option A: Pre-filter + Claude rerank (chosen)
| Dimension | Assessment |
|---|---|
| Complexity | Medium |
| Cost | One Claude call per business profile version (cached) |
| Scalability | Pre-filter bounds prompt size regardless of marketplace size |
| Team familiarity | High: reuses `config_claude.py` and the existing `AiService` client |

### Option B: Embeddings + vector search
**Pros:** scales to very large pools. **Cons:** needs an embedding provider and vector index (Atlas Vector Search);
gives similarity, not explanations or skill gaps; overkill for hundreds of bookkeepers.

### Option C: Improve rules only
**Pros:** cheapest. **Cons:** does not deliver the AI matching the proposal promises.

## Trade-off Analysis
Rules are cheap, explainable and stable; the LLM adds judgement and the "why" the proposal asks for. Bounding the LLM
to the top N keeps cost and latency predictable, and the fallback keeps the feature available when the AI is down.

## Consequences
- Easier: owners see why a candidate matches and where they fall short.
- Harder: match order can change when the profile changes (new cache entry); the AI's output must be validated.
- Revisit: switch the pre-filter to vector search if the pool grows past a few thousand.

## Action Items
1. [ ] Fix text normalisation in the pre-filter (Full-time ≠ Part-time) with tests.
2. [ ] `POST /api/v1/match/rank` + pytest.
3. [ ] `AiService.rankMatches`, `MatchResult` cache, fallback path + tests.
4. [ ] Owner UI shows reasons and skill-gap chips.
