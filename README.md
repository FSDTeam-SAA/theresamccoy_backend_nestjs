# The Bookkeepers Marketplace: API

REST API for **The Bookkeepers Marketplace**, a platform that recruits, vets, trains
and certifies bookkeepers and matches them with businesses. Bookkeepers apply, take a
scored skills assessment and training, and are approved into a marketplace. Business
owners apply, get matched, interview, sign a contract, pay a 10% platform fee and then
work with the bookkeeper through the platform.

Built with **NestJS 11 + MongoDB (Mongoose)**. It serves four web apps:

| App | Folder | Port | Roles |
| --- | --- | --- | --- |
| Public website | `theresamccoy-website` | 3000 | anyone |
| Business-owner dashboard | `theresa-business-owner-dashboard` | 3001 | `business` |
| Bookkeeper dashboard | `theresamccoy-bookkeeper-dashboard` | 3002 | `bookkeeper` |
| Admin dashboard | `theresamccoy-admin-dashboard` | 3003 | `admin` |
| **This API** | `theresamccoy_backend_nestjs` | **5001** | `/api/v1` |

> **Start here for frontend work:** [FRONTEND_INTEGRATION_GUIDE.md](./FRONTEND_INTEGRATION_GUIDE.md)
> (every endpoint, grouped by user journey) and the live Swagger UI at
> `http://localhost:5001/api/docs`.

---

## Quick start

### Requirements

- **Node.js 20 or newer** and npm (the Docker image uses Node 20)
- **MongoDB 8** (local, Atlas, or the Docker one below)
- Docker Desktop (optional, for the local MongoDB and for container builds)

### Install and run

```bash
# 1. Safety check, before installing anything (see "Security" below)
node scripts/check-hidden-payloads.cjs

# 2. Install
npm ci

# 3. Configure
cp .env.example .env           # then set the secrets (see "Environment variables")

# 4. Start a local MongoDB (skip if you have your own)
docker compose -f docker-compose.local.yml up -d

# 5. Run the API with auto-reload
npm run start:dev              # http://localhost:5001  ·  Swagger: /api/docs

# 6. Create the first admin account (needed for the admin dashboard)
#    Set ADMIN_BOOTSTRAP_EMAIL and ADMIN_BOOTSTRAP_PASSWORD (12+ chars) in .env first
npm run admin:create
```

`.env.example` is set up for local development: port `5001`, the four frontend origins
in `CORS_ORIGIN`, and a local MongoDB. Replace the two `*_TOKEN_SECRET` placeholders with
long random values (`openssl rand -hex 32`).

Without SMTP configured, in `development` the **email verification and password-reset
codes are printed in the server log** instead of being emailed.

### Other run modes

```bash
npm run build && npm run start:prod   # compiled build (node dist/main.js)
npm run start:debug                   # watch mode with the Node inspector
```

---

## Environment variables

Copy `.env.example` to `.env`. **Never commit `.env`.**

| Group | Variables | Notes |
| --- | --- | --- |
| Core | `NODE_ENV`, `PORT` (5001), `APP_NAME`, `MONGO_URI`, `CORS_ORIGIN` | `CORS_ORIGIN` is a comma-separated list of the frontend origins |
| Auth | `ACCESS_TOKEN_SECRET`, `ACCESS_TOKEN_EXPIRES` (`1h`), `REFRESH_TOKEN_SECRET`, `REFRESH_TOKEN_EXPIRES` (`7d`), `REFRESH_COOKIE_SAME_SITE` (`lax`), `BCRYPT_SALT_ROUNDS` | Use `none` for the cookie only when the API and frontends are on different registrable domains |
| Email | `EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_ADDRESS`, `EMAIL_PASS`, `EMAIL_FROM`, `EMAIL_SENDER_NAME` | Verification codes, password reset, notification emails |
| Uploads (S3) | `AWS_REGION`, `AWS_BUCKET_NAME`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_PUBLIC_BASE_URL`, `AWS_UPLOAD_FOLDER`, `AWS_MAX_FILE_SIZE_MB`, `AWS_MAX_FILES` | Optional to start; upload routes (resume, photos, certificates) return "AWS S3 is not configured" until set |
| Payments | `STRIPE_PUBLISHABLE_KEY`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | Optional to start; payment routes return 503 until set |
| Anti-abuse | `RECAPTCHA_SECRET`, `RECAPTCHA_MIN_SCORE` (0.5), `THROTTLE_GLOBAL_PER_MINUTE` (120), `THROTTLE_AUTH_PER_MINUTE` (10), `INTERNAL_API_KEY`, `TRUST_PROXY` | reCAPTCHA is skipped when the secret is unset (local only) |
| Behaviour | `REQUIRE_EMAIL_VERIFICATION` (`true`) | Set `false` only for demos |
| AI service | `AI_SERVICE_URL`, `AI_SERVICE_TIMEOUT_MS` (45000) | See "AI integration" |
| Bootstrap | `ADMIN_BOOTSTRAP_EMAIL`, `ADMIN_BOOTSTRAP_PASSWORD` | Used only by `npm run admin:create` |

**In production** the API refuses to start unless: both token secrets are unique,
at least 32 characters and different from each other; `MONGO_URI` is set;
`CORS_ORIGIN` lists explicit origins (no `*`); and `RECAPTCHA_SECRET` is set.

---

## Scripts

| Command | What it does |
| --- | --- |
| `npm run start:dev` | Run with auto-reload |
| `npm run build` | Compile to `dist/` |
| `npm run start:prod` | Run the compiled build |
| `npm run lint` | ESLint (auto-fixes) |
| `npm run format` | Prettier |
| `npm test` | Unit tests (Jest) |
| `npm run test:e2e` | HTTP-level tests with mocked persistence |
| `npm run test:integration` | Workflow tests against an in-memory MongoDB |
| `npm run check` | Build, then unit and e2e tests |
| `npm run admin:create` | Create the first admin from `ADMIN_BOOTSTRAP_*` |
| `npm run docs:openapi` | Regenerate `docs/openapi.json` |
| `npm run docs:api` | Regenerate `docs/api-reference.md`, `docs/api-routes.json` and the Postman collection |
| `npm run security:payloads` | Scan for hidden/obfuscated code (see "Security") |

### Testing

```bash
npm test                    # unit
npm run test:e2e            # HTTP layer, persistence mocked
npm run test:integration    # real workflows on mongodb-memory-server
```

`test:integration` downloads a MongoDB binary the first time it runs (needs network
access), then runs the full registration → application → engagement → payment
workflows against an isolated in-memory database. It does not touch your local data.

---

## What it does

### Modules (`src/app/module/*`)

| Module | Purpose |
| --- | --- |
| `auth` | Register, email verification, login, refresh, forgot/reset/change password |
| `user` | Account profile (name, phone, photo) and admin user management |
| `bookkeeper` | 5-step application, profile, marketplace listing, admin vetting, AI CV |
| `businesswoner` | Business intake form and admin approval *(sic: the module name is spelled this way throughout)* |
| `application` | Assessment forms, submissions, AI scoring, admin form builder and review |
| `course`, `certificate` | Training: courses, modules, lessons, quizzes, assignments, progress, certificates |
| `match-bookkeepers` | Rule-based matching of bookkeepers to an approved business |
| `request`, `meeting-schedule` | Interview request → admin schedules the meeting |
| `engagement` | Contract, signing, 10% platform-fee payment, messaging, completion |
| `review` | Ratings after a completed engagement |
| `support` | Platform support chat between users and admins |
| `notification` | In-app notifications, workflow listener, scheduled reminders |
| `payment`, `subscribe`, `webhook` | Subscription plans and the Stripe webhook |
| `dashboard`, `contact`, `content` | Role dashboards, contact form, editable website page content (CMS) |
| `ai` | Client for the external AI service |

Shared pieces: `src/app/events` (typed domain events), `src/app/throttle` (rate limiting),
`src/app/middlewares` (auth guard, reCAPTCHA guard, global error filter),
`src/app/helpers` (S3 uploads, mailer, pagination).

### The marketplace workflow

```
bookkeeper:  register → verify email → apply (5 steps) → skills assessment (AI-scored)
             → training → admin approval → listed in the marketplace
business:    register → verify email → intake form → admin approval → matches
together:    interview request → bookkeeper accepts → admin schedules meeting
             → admin creates the contract (engagement)
             → bookkeeper signs → business signs → business pays the 10% fee
             → active (messaging and contact details unlock) → completed → reviews
```

Engagement status: `contacted → bookkeeper_signed → awaiting_payment → active → completed`
(or `cancelled`). Only a verified Stripe payment (webhook) activates an engagement.
See [docs/engagement-workflow.md](docs/engagement-workflow.md).

Every step above emits a **domain event**. A listener turns events into in-app
notifications (and emails when someone must act), and an hourly job sends reminders for
upcoming interviews, unsigned contracts and unpaid fees, each at most once.

### Conventions every client should know

- **Response envelope:** `{ statusCode, success, message, meta?, data }`; errors add
  `errorSources[]` and, for a few cases, a stable `code` (`EMAIL_NOT_VERIFIED`,
  `RECAPTCHA_FAILED`, `RECAPTCHA_UNAVAILABLE`).
- **Auth:** `Authorization: Bearer <accessToken>`; the refresh token is an httpOnly
  cookie used by `POST /auth/refresh`. Roles: `bookkeeper`, `business`, `admin`.
- **Contact privacy:** emails, phones and addresses are stripped from responses unless
  the caller is an admin, owns the record, or a paid engagement unlocked them.
- **Rate limits:** per user (or IP) on every route; stricter per-email limits on
  login/OTP routes. Trusted frontend servers can send `x-internal-key`.
- **reCAPTCHA v3** on register, contact, business intake and application submit, via the
  `x-recaptcha-token` header.
- **Validation:** unknown fields are silently dropped, so use the exact DTO names (some
  are historically misspelled, e.g. `resentEmployer`, `quiceBooksOnline`; the guide lists them).
- **Lists** accept `page`, `limit`, `sortBy`, `sortOrder`, `searchTerm`.

### AI integration

AI features live in a **separate AI service**; this API only calls it
(`src/app/module/ai`), over HTTP at `AI_SERVICE_URL`:

| Feature | Endpoint on the AI service |
| --- | --- |
| Assessment scoring (on submit, and admin "re-run") | `POST /api/v1/assessment/evaluate` |
| CV generation | `POST /api/v1/cv/generate` |
| CV refinement | `POST /api/v1/cv/refine` |

Calls take up to ~45 s. An upstream failure is returned as **502/503**, never as 401/404,
so clients don't mistake it for an expired session.

---

## Documentation

| Document | Contents |
| --- | --- |
| [FRONTEND_INTEGRATION_GUIDE.md](FRONTEND_INTEGRATION_GUIDE.md) | Every endpoint by user journey, with payloads and gotchas |
| `/api/docs` (Swagger UI), `/api/docs-json` | Live, interactive reference |
| [docs/api-reference.md](docs/api-reference.md), [docs/api-routes.json](docs/api-routes.json) | Generated route inventory |
| [docs/openapi.json](docs/openapi.json), [docs/backend.postman_collection.json](docs/backend.postman_collection.json) | Import into Postman/Insomnia |
| [docs/engagement-workflow.md](docs/engagement-workflow.md) | Request → meeting → contract → payment |
| [docs/backend-audit.md](docs/backend-audit.md) | Design audit and what is verified |
| [docs/deployment.md](docs/deployment.md) | Docker, VPS and GitHub Actions deployment |

Regenerate the generated docs after changing routes: `npm run docs:openapi && npm run docs:api`.

---

## Stripe (local testing)

```bash
# In .env: STRIPE_SECRET_KEY=sk_test_...   STRIPE_WEBHOOK_SECRET=whsec_...
stripe listen --forward-to localhost:5001/api/v1/webhook
```

Paying an engagement's fee returns a `clientSecret` for Stripe Elements; the webhook
(`POST /api/v1/webhook`, signature-verified) is what activates the engagement.

---

## Security

- **Hidden-payload guard.** Obfuscated code was injected into this repository twice
  (an `init` file run by the npm scripts, and a line hidden in `eslint.config.mjs`).
  `npm run security:payloads` (`scripts/check-hidden-payloads.cjs`) flags over-long
  lines, code hidden after long whitespace runs, unexpected `node <file>` in npm
  scripts, and auto-run editor tasks. **Run it before `npm ci` on a new machine or
  after merging someone else's branch**; CI runs it first.
- **Never commit `.env`** or any real secret. Rotate secrets if they were ever committed.
- Passwords are hashed with bcrypt; OTP codes are stored hashed, single-use and
  attempt-limited; a password change or reset invalidates all existing tokens.

---

## Project structure

```
src/
├── main.ts                    # bootstrap: CORS, cookies, validation, Swagger, trust proxy
├── app.module.ts
└── app/
    ├── config/                # env parsing + production start-up checks
    ├── events/                # typed domain events
    ├── throttle/              # rate-limit configuration
    ├── middlewares/           # auth guard, reCAPTCHA guard, global exception filter
    ├── helpers/               # S3 upload, mailer, pagination, query helpers
    ├── errors/, utils/        # error mappers, response interceptor, contact redaction
    └── module/<feature>/      # controller · service · entity · dto · module
test/                          # e2e and integration specs
scripts/                       # admin bootstrap, docs generators, payload guard
docs/                          # API reference, OpenAPI, workflow, deployment
```

---

## Docker and deployment

- Local MongoDB only: `docker compose -f docker-compose.local.yml up -d`
- Production image and CI/CD: see [docs/deployment.md](docs/deployment.md)
  (multi-stage `Dockerfile`, `docker-compose.yml`, `.github/workflows/deploy.yml`).

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| Login says "Verify your email" | Enter the 6-digit code (printed in the server log when SMTP is unset), or set `REQUIRE_EMAIL_VERIFICATION=false` locally |
| Upload returns "AWS S3 is not configured" | Set `AWS_BUCKET_NAME` (and region/credentials) |
| Payments return 503 | Set the Stripe keys; run `stripe listen` for webhooks |
| 429 from a frontend server | Set `INTERNAL_API_KEY` here and send it as `x-internal-key` from server code |
| Refresh cookie not sent | Use `localhost` everywhere (not `127.0.0.1`), and keep `credentials: true` on requests |
| API won't start in production | Check the four start-up requirements under "Environment variables" |
