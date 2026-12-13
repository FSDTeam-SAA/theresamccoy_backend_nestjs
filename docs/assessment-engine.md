# Assessment engine

How bookkeeper assessments are built, taken, scored and benchmarked (proposal: "Assessment
Engine — multiple question types, anti-cheating measures, automated scoring with AI assistance,
benchmarking against industry standards").

## Building a form (admin)

`POST /admin/application-forms`, `PATCH /admin/application-forms/:id` — the form body:

| Field | Meaning |
|---|---|
| `durationMinutes` (1–480) | Time allowed. |
| `timed` (bool, default false) | Enforce `durationMinutes` on the server from the attempt's start. |
| `benchmarkScore` (0–100, default 70) | Industry-standard score results are compared against. |
| `sections[].questions[]` | Questions; types below. |

Question fields added for scoring:

| Field | Types | Meaning |
|---|---|---|
| `correctOption` | `select`, `radio` (and their sub-questions) | Answer key: the **value** (or label) of the correct option. Graded in code; never sent to candidates. Must be one of the options (400 otherwise). |
| `points` (0–100, default 1) | `select`, `radio` | Weight in the overall score. |
| `rubric[]` `{criterion, maxPoints 1–100}` (≤20) | `case_study`, `practical` | Marking criteria. Required (≥1) for these types. |

Question types: `text`, `textarea`, `number`, `select`, `radio`, `checkbox`, `sub_question`,
`table`, **`case_study`** (written answer to a scenario in `description`), **`practical`**
(hands-on task answered in writing). Free-text, number, checkbox and table questions are
recorded but not scored.

## Taking an assessment (bookkeeper)

| Call | Purpose |
|---|---|
| `GET /applications/forms` | Forms with `timed`, `durationMinutes`, `benchmarkScore`, `attemptsUsed`, `maxAttempts`, latest `mySubmission` (`attempt`, `deadlineAt`, `status`, `score`). |
| `GET /applications/form/:formId` | The form **without answer keys**. |
| `POST /applications/start` `{formId}` | Starts (or resumes) the attempt. Returns the draft with `startedAt`, `deadlineAt` (timed forms), `attempt`, and `serverNow` (use it to correct the countdown for clock skew). 409 when retakes are not allowed (message says why: already passed / no attempts left / retake available from &lt;ISO date&gt;). |
| `POST /applications/save` | Autosave answers (unchanged body). Also starts the attempt if needed. **409** once the deadline + 30 s grace has passed. Returns the draft + `serverNow`. |
| `POST /applications/:submissionId/integrity` `{events: [{type, at?}]}` (1–50 per call) | Records browser signals for the running attempt. `type` ∈ `tab_hidden`, `window_blur`, `copy`, `paste`, `context_menu`, `fullscreen_exit`, `devtools_open`. Returns `{recorded, flagged}`. Batch and send every few seconds; ignore failures. |
| `PATCH /applications/:submissionId/submit` | Final submit. Required answers are enforced unless time is up (then missing answers score zero). |
| `GET /applications/my/:formId` | Latest attempt with `score`, `scoringStatus`, `autoSubmitted`, `calculationResult` (candidate view: `scores`, `summary`, `skill_gaps`, `core_competencies`, `rubric_results[]` with per-criterion `awarded`/`max_points`/`rationale` and `feedback` — **no per-question correct options**), `benchmark` `{percentile, peers, benchmarkScore, meetsBenchmark}`, `policy` `{attemptsUsed, maxAttempts, attemptsLeft, passed, retakeAvailableAt}`, `serverNow`. |

Timed attempts that run out are submitted by the server within 5 minutes (`autoSubmitted: true`).

Retakes: limited by admin settings `assessmentMaxAttempts` (default 3) and
`assessmentRetakeCooldownDays` (default 7). An approved attempt ends retakes.

## Scoring

- Choice questions **with** `correctOption`: graded in code (deterministic).
- Choice questions **without** a key: graded by the AI service (`/assessment/evaluate`), which also
  writes skill areas, highlights and the profile summary. Keys are sent along as `correct_option`
  and always win.
- `case_study` / `practical`: marked per criterion by the AI service (`/assessment/rubric-score`).
- Unanswered questions score zero. Overall = earned points / possible points × 100.
- If the AI is unavailable the attempt is still submitted with `scoringStatus: "pending"`; the
  score then covers only what could be marked. Admins re-run with
  `POST /admin/application-submissions/:id/evaluate-ai` or set a score in the review (which also
  settles `pending`).

## Reviewing (admin)

`GET /admin/application-submissions/:id` adds: `attempt`, `startedAt`, `deadlineAt`,
`autoSubmitted`, `integrityEvents[]` `{type, at}`, `integrityFlagged`, `scoringStatus`,
`calculationResult` (full, including `question_results`, `rubric_results`, `summary`,
`ai_errors`), and `benchmark` `{percentile, peers, benchmarkScore, meetsBenchmark}`.

Admin setting `assessmentIntegrityFlagThreshold` (default 5) sets how many integrity events flag an
attempt.
