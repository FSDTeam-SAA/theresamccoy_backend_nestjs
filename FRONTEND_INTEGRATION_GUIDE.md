# Frontend Integration Guide: Bookkeepers Marketplace API

> **Version:** 4.0 (2026-12-10). This replaces v3.0, which had wrong port, reset-password, cookie and status details.
> **Source of truth:** the code. This guide is checked against `docs/api-routes.json` (162 routes), which is generated from the live Swagger document.
> **Base URL (local):** `http://localhost:5001/api/v1` · **Swagger UI:** `http://localhost:5001/api/docs` · **OpenAPI JSON:** `/api/docs-json`
> **Business scope:** the client proposal *"The Bookkeepers Marketplace Platform"*. Its two user journeys structure this guide (§3 and §4).

| App | Port | Roles | Env var for the API |
|---|---|---|---|
| Website (public + auth) | 3000 | anyone | `NEXT_PUBLIC_API_URL` |
| Business-owner dashboard | 3001 | `business` | `NEXT_PUBLIC_API_URL` |
| Bookkeeper dashboard | 3002 | `bookkeeper` | `NEXT_PUBLIC_API_URL` |
| Admin dashboard | 3003 | `admin` | `NEXT_PUBLIC_BACKEND_API_URL` |

**What changed since v3.0:**
- port **5001**
- reset-password needs `resetToken`
- the refresh cookie is `SameSite=Lax`
- engagements have an `awaiting_payment` status
- admin lists bookkeepers with `/bookkeeper/admin/all`
- the canonical support routes are `/support/*`
- new in v4: email verification (§2.1), rate limits (§1.6), reCAPTCHA (§1.7), notifications (§5) and error `code`s (§1.3)

---

## 1. Global conventions (read these first)

### 1.1 Authentication
- **Access token:** `POST /auth/login` returns it as `data.accessToken`. Send it as `Authorization: Bearer <token>`. Its lifetime is `ACCESS_TOKEN_EXPIRES` (`1h` recommended).
- **Refresh token:** an **httpOnly cookie** named `refreshToken`, set by login.
  - `Path=/`, `SameSite=Lax` (configurable with `REFRESH_COOKIE_SAME_SITE`), `Secure` only in production.
  - `POST /auth/refresh` reads the cookie and returns `{ accessToken }`. The refresh token is not rotated.
  - Password change or reset bumps `tokenVersion`, which invalidates every token issued before.
- **Recommended frontend pattern (NextAuth):**
  - Login runs on the Next server inside `authorize()`, so the browser never receives the cookie.
  - In `authorize()`, read `refreshToken` from the `Set-Cookie` header and store it in the encrypted NextAuth JWT.
  - In the `jwt` callback, refresh on the server: call `POST /auth/refresh` with the header `Cookie: refreshToken=<value>` when less than 60 s of the access token remain.
  - This also prevents the localhost apps from overwriting each other's cookie, since cookies are not isolated by port.
- **Logout:** `POST /auth/logout` clears the cookie. With server-side refresh, signing out of NextAuth is enough.
- **Roles:** `'bookkeeper' | 'business' | 'admin'`. Self-registration only allows `bookkeeper` or `business`.
- **Auth guard behaviour:** every request reloads the user. A suspended user, or a stale `tokenVersion`, gets **401**. The role is always taken from the database, not from the token.
- **Login response:** `data.user` is returned **without** `email`, `phoneNumber` and `address` (contact redaction runs before authentication). Call `GET /user/profile` to get them.

### 1.2 Success envelope
```json
{ "statusCode": 200, "success": true, "message": "…", "meta": { "page": 1, "limit": 10, "total": 42 }, "data": {} }
```
- `meta` is present only on paginated lists.
- Unwrap `data` and `meta` in one place: the HTTP client.

### 1.3 Error envelope and error codes
```json
{ "success": false, "statusCode": 403, "message": "Verify your email before signing in",
  "errorSources": [{ "path": "", "message": "…" }], "code": "EMAIL_NOT_VERIFIED" }
```
- `errorSources[].path` names the failing field for validation errors. Map it onto your form fields.
- `code` appears only when the server gives a stable reason. Branch on `code`, never on `message`.

| `code` | Status | Meaning / frontend action |
|---|---|---|
| `EMAIL_NOT_VERIFIED` | 403 | Login blocked. Route to the verify-email screen (§2.1). |
| `RECAPTCHA_FAILED` | 403 | Missing, invalid or low-score token. Re-run reCAPTCHA and retry once, then show "verification failed". |
| `RECAPTCHA_UNAVAILABLE` | 503 | Google was unreachable. Ask the user to retry. |

**Status codes to expect:**
- **409:** a workflow step is out of order, for example signing out of turn.
- **429:** rate limited (§1.6).
- **502 / 503:** the AI service or another external dependency failed. These **never** become 401/404, so never treat them as a session problem.

### 1.4 Contact-privacy redaction
- The server strips these fields from every response: `email`, `phone`, `phoneNumber`, `businessEmail`, `businessPhoneNumber`, `address`, `businessLocation`, `website`, `linkedInProfile`, `uploadResume`, `uploadAssessment`.
- They are kept when any of these apply:
  - the caller is `admin`
  - the caller is reading their **own** record
  - the call is `GET /engagement/:id/contacts` after the platform fee is paid
- Public bookkeeper search can't filter or search by contact fields either. Those filters are admin-only.

### 1.5 Validation
- `ValidationPipe({ whitelist: true, transform: true })` **silently drops unknown fields**.
- Use the exact DTO names, including the misspellings in §3.2. Keep the mapping in one `mappers.ts` file so the misspellings stay out of UI code.

### 1.6 Rate limits
There are two limiters. A `429` returns `message: "Too many requests…"`.

| Limiter | Applies to | Keyed by | Default |
|---|---|---|---|
| `default` | every route | verified user id (bearer token), otherwise client IP | 120 requests per minute |
| `credentials` | `register`, `login`, `forgot-password`, `verify`, `reset-password`, `verify-email`, `resend-verification`, `change-password` | **submitted email** (register and change-password use the IP) | 10 requests per minute |

- `refresh`, `logout` and the Stripe `webhook` are not rate limited.
- **Server-side calls** (SSR pages, NextAuth) all come from one Next server IP. Send `x-internal-key: <INTERNAL_API_KEY>` from **server code only** to bypass the `default` limiter. Never put this key in a `NEXT_PUBLIC_*` variable.

### 1.7 reCAPTCHA v3 (public forms)
- **Protected routes and their `action` values:**

  | Route | `action` |
  |---|---|
  | `POST /auth/register` | `register` |
  | `POST /contact` | `contact` |
  | `POST /businesswoner` | `business_intake` |
  | `POST /bookkeeper/profile/me/application/submit` | `bookkeeper_application` |

- Run `grecaptcha.execute(siteKey, { action })` and send the token in the **`x-recaptcha-token` header**. A header works the same for JSON and multipart requests.
- The action must match the table above. The minimum score is 0.5.
- The check is skipped when the server has no `RECAPTCHA_SECRET` (local development), but production refuses to start without it. Always send the header.

### 1.8 Ids: profile ids vs user ids
| Entity | Its references |
|---|---|
| `Request`, `MeetingSchedule` | `bookkeeperId` = **Bookkeeper profile** `_id`; `businessId` = **Businesswoner profile** `_id` |
| `Engagement`, `Review`, `Notification`, `SupportMessage` | **User** `_id`s |
| Public routes | `/bookkeeper/:id` takes the **profile** `_id`; `/reviews/user/:userId` takes the **User** `_id` (the profile's `userId`) |

### 1.9 Realtime
- There is no websocket yet; a socket.io gateway is planned (§6).
- Until then, poll with TanStack Query `refetchInterval`, and only while the tab is visible:

  | What | Interval |
  |---|---|
  | Open chat thread | 5 s |
  | Inbox | 30 s |
  | Notification badge | 30 s |

---

## 2. Website: public pages and authentication

### 2.1 Auth lifecycle
| Screen | Endpoint | Body | Notes |
|---|---|---|---|
| Sign up | `POST /auth/register` | `{ firstName, lastName, email, password (min 6), role: 'bookkeeper' \| 'business' }` | reCAPTCHA `register`. Emails a **6-digit verification code** (valid 1 h). |
| **Verify email** | `POST /auth/verify-email` | `{ email, otp }` | Single use, 5 attempts. On success, go to login. |
| **Resend code** | `POST /auth/resend-verification` | `{ email }` | 60 s cooldown (429). Always returns the same generic message (no account enumeration). |
| Sign in | `POST /auth/login` | `{ email, password }` | Returns `{ accessToken, user }` and sets the cookie. 403 `EMAIL_NOT_VERIFIED` if unverified. 401 wrong password, 404 unknown email, 403 suspended. |
| Refresh | `POST /auth/refresh` | none (cookie) | Returns `{ accessToken }`. |
| Forgot password | `POST /auth/forgot-password` | `{ email }` | Emails a reset code (1 h, 60 s cooldown). |
| Verify reset code | `POST /auth/verify` | `{ email, otp }` | Returns `{ resetToken, expiresInSeconds: 600 }`. **This is not email verification.** |
| Reset password | `POST /auth/reset-password` | `{ email, resetToken, newPassword }` | `resetToken` is required. All existing sessions are invalidated. |
| Change password | `POST /auth/change-password` | `{ oldPassword, newPassword }` | Signed-in users. Invalidates existing tokens, so sign in again. |
| Log out | `POST /auth/logout` | none | Clears the cookie. |

- Accounts created by an admin, and accounts that existed before v4, count as verified.
- After sign-up, hand the user off to the app for their role (bookkeeper → `:3002`, business → `:3001`, admin → `:3003`, whose home is `/`).

### 2.2 Public marketplace and site
| Page | Endpoint | Notes |
|---|---|---|
| Marketplace list | `GET /bookkeeper` | `?searchTerm=&firstName=&lastName=&city=&state=&zipCode=&industry=&skill=&software=&certification=&minExperience=&page=&limit=&sortBy=&sortOrder=`. Returns **approved** bookkeepers only. Public `sortBy` is limited to `createdAt`, `hourlyRate`, `yearsOfExperience`, `projectsCompleted` and `firstName`; any other value silently falls back to `createdAt` (sorting by contact fields would leak them). |
| Bookkeeper profile | `GET /bookkeeper/:id` | Profile `_id`. 404 unless approved. Includes `generatedCv`, `skills`, `certifications`, `portfolio`, `assessmentHighlights`, `ownWordsQuote`, `workHistory`. |
| Profile reviews | `GET /reviews/user/:userId` | Returns `data: Review[]` and **`meta: { averageRating, totalReviews }`** (the rating summary is in `meta`, not a separate field). `GET /reviews/me` has the same shape. |
| CMS page content | `GET /content/:slug` | `slug` is one of `home`, `about`, `training`, `apply`, `contact`. 404 while unpublished; fall back to static copy. |
| Training catalog | `GET /course/catalog/public` | Published courses. |
| Pricing plans | `GET /subscribe`, `GET /subscribe/:id` | |
| Contact form | `POST /contact` | `{ fullName, email, phoneNumber?, message? }` with reCAPTCHA `contact`. |

Marketplace filter values:
- **`industry`:** partial match on industry experience, e.g. `healthcare`.
- **`skill`:** partial match on skills, specializations or core bookkeeping skills, e.g. `payroll`.
- **`certification`:** partial match on a certification title, e.g. `xero`.
- **`minExperience`:** minimum `yearsOfExperience` (number).
- **`software`:** one of `quickbooks`, `xero`, `freshbooks`, `wave`, `excel`, `bill`, `gusto`. Any other value returns 400.

---

## 3. Bookkeeper journey (bookkeeper dashboard, :3002)

These sections follow proposal steps 01–19. Step 15 (matching) happens on the business side.

### 3.1 Dashboard
`GET /dashboard/bookkeeper` returns all of the following in one call:
- `bookkeeperId`, `marketplaceStatus`, `availability`, `vettingStatus`, `assessmentScore`
- `profileCompletion { percentage, checklist }`
- `trainingProgress`
- `assessments[]`
- `activeProjectsCount`, `pendingRequestsCount`
- `recentMessages`

`GET /dashboard/me` gives a lighter summary.

### 3.2 Application (steps 03–04)
**Option A: five-step wizard.** Save `data._id` from step 1. **Each step is saved on the server when the user presses Next.**

| Step | Endpoint | Body (exact DTO names) |
|---|---|---|
| 1 Personal | `POST /bookkeeper` | `{ firstName, lastName, email, phoneNumber, city, state, zipCode, linkedInProfile }` |
| 2 Experience | `POST /bookkeeper/:id/experience` | `{ experience, highestBookkeeperCredential, resentEmployer, industryExperience, bookkeeperBackground }` |
| 3 Skills | `POST /bookkeeper/:id/skills` | `{ quiceBooksOnline, quickBooksDesktop, xero, freshBooks, waveAccounting, excelSheets, billMemo, gusto, aiTools, bookkeepingselect: string[], specialyTrackInterest }`. Each software field is a proficiency such as `"Advanced"`; use `"None"` for none. |
| 4 Assessment & resume | `POST /bookkeeper/:id/assessment` | multipart: `downloadAssessment?`, files `uploadResume`, `uploadAssessment` |
| 5 Availability | `POST /bookkeeper/:id/availability` | `{ workArrangement, engagmentType, availabilityDays: string[], hourRateRange, mountlyInterest, referralSourse, referralName, additionalNote }` |
| Submit | `POST /bookkeeper/profile/me/application/submit` | no body. reCAPTCHA `bookkeeper_application`. Requires `uploadResume`, `skills`, `yearsOfExperience` and `educationalQualification`; a 400 lists whatever is missing. Re-submitting is allowed after a rejection. |

**Option B: single-page form.** `PATCH /bookkeeper/profile/me` (multipart, §3.3) with `uploadResume`, `uploadCoverLetter`, `specializations`, `educationalQualification`, `certifications` and `certificateDocuments`, then call Submit.

**Status:** `GET /bookkeeper/profile/me`, fields `status` (`pending | approved | rejected`), `applicationStatus` (`draft | submitted`) and `rejectionReason`. There is **one** application per bookkeeper, not a list.

### 3.3 Profile and AI CV
| Action | Endpoint | Notes |
|---|---|---|
| View | `GET /bookkeeper/profile/me` | |
| Edit | `PATCH /bookkeeper/profile/me` | multipart (details below) |
| AI generate CV | `POST /bookkeeper/profile/me/cv/generate` | body `{}`. Takes up to about 45 s, so use a 60 s client timeout and show progress. Returns `{ bookkeeperId, cvGeneratedAt, generatedCv }`. |
| AI refine CV | `POST /bookkeeper/profile/me/cv/refine` | `{ scope, index?, instruction, cv? }`. `scope` is one of `full`, `headline`, `chips`, `summary`, `coreCompetencies`, `assessment`, `industriesServed`, `experience`, `ownWords`, `education`. |

`PATCH /bookkeeper/profile/me` fields (all optional):
- **Text:** `firstName`, `lastName`, `email`, `phoneNumber`, `city`, `state`, `professionalTitle`, `profileTagline`, `professionalBio`, `education`, `lastEducationalQualification`, `educationalQualification`, `industryExperience`, `assessmentProvider`, `ownWordsQuote`, `ownWordsContext`, `hourlyRate`, `projectsCompleted`, `yearsOfExperience`, `availability`
- **JSON-string arrays:**
  - `languages`, `skills`, `specializations`, `assessmentHighlights` (arrays of strings)
  - `certifications` as `[{ title, issuer, year: number, documentUrl }]`
  - `portfolio` as `[{ title, description, department, fileUrl }]`
  - `workHistory` as `[{ title, industry, employmentType, workMode, startYear, endYear, isCurrent, description }]`
- **Files** (documents must be **PDF**; Word files are rejected):
  - `profilePicture` (an image)
  - `uploadResume`
  - `uploadCoverLetter` (alias `coverLetter`)
  - `portfolioFiles[]` and `certificateDocuments[]` (alias `certificationFiles`)
- **Matching files to items.** By default file *N* goes to item *N* of the JSON array, with no
  gaps, so a single new file would land on the first item. To attach files to specific items,
  give those items an `uploadIndex` (the 0-based position of the file in this request). When
  any item has `uploadIndex`, only items that have it receive a file, and items without a new
  file keep their `fileUrl` / `documentUrl`. An `uploadIndex` with no matching file returns 400.
- **Email is not changed by this route.** `email` here updates only the profile's contact
  address; the account's sign-in email is untouched.

### 3.4 Assessment and automatic scoring (steps 05–06)
| Action | Endpoint | Notes |
|---|---|---|
| List forms | `GET /applications/forms` | Items include `mySubmission: { _id, status, score, submittedAt } \| null`. |
| Open form | `GET /applications/form/:formId` | Question types: `text`, `textarea`, `number`, `select`, `radio`, `checkbox`, `sub_question`, `table`. |
| Load draft or result | `GET /applications/my/:formId` | |
| Autosave | `POST /applications/save` | `{ candidateName, date, positionName, time, formId, answers: [{ questionId, value?, subAnswers?, tableAnswers? }] }`. Debounce about 1.5 s. |
| Submit and AI score | `PATCH /applications/:submissionId/submit` | **Synchronous AI call** of up to about 45 s, so show a blocking "scoring…" state. If the AI fails (502/503), the submission **stays a draft** and the user can retry. On success it returns `score` and `calculationResult` (skill areas, gaps, highlights). |

### 3.5 Training LMS (steps 07–09)
| Action | Endpoint |
|---|---|
| My courses + progress | `GET /course/my/all`, `GET /course/my/overview`, `GET /course/enrollments/me` |
| Browse / detail | `GET /course`, `GET /course/:courseId` |
| Enroll | `POST /course/:courseId/enroll` |
| Progress | `GET /course/:courseId/progress` |
| Complete lesson | `POST /course/:courseId/lesson/:lessonId/complete` (lessons must be completed **in order**) |
| Notes | `GET` / `PUT /course/:courseId/lesson/:lessonId/note` with `{ note }` |
| Quiz | `POST /course/:courseId/lesson/:lessonId/quiz/submit` with `{ answers: [{ quizId, answer }] }` (pass mark 80%), then `GET /course/:courseId/quiz-attempts/me` |
| Assignment | `POST /course/:courseId/lesson/:lessonId/assignment` (multipart `file`: PDF, DOC(X), XLS(X), CSV, TXT, PNG or JPG), then `GET /course/:courseId/submissions/me` |

### 3.6 Certificates and badges (step 10)
- A certificate is **issued automatically** when a bookkeeper completes every lesson of a course (`course.completed` event → `certificate.issued` notification + email). IDs look like `TBM-2026-AB12CD34`. Admins can still issue manually (`POST /certificate`).
- `GET /certificate` takes `?title=&searchTerm=&page=&limit=`. For a bookkeeper, `bookkeeperId` and `courseId` come populated.
- `GET /certificate/:id` returns one record; `GET /certificate/:id/pdf` streams a PDF rendered on demand (fetch with the bearer token as a blob).
- `GET /certificate/badges/me` returns derived badges `{ key, name, kind: course|milestone, earnedAt }` (one per certificate, plus 1, 3 and 5 certificate milestones).
- **Public:** `GET /certificate/verify/:certificateID` (no token) returns `{ valid: false }` or `{ valid: true, certificateID, title, holderName, courseName, instructor, issueDate }`. No contact details are exposed.
- Certificates for courses finished before auto-issue existed are not back-filled; an admin can issue them.

### 3.7 Interview → contract → project (steps 16–18)
| Tab / action | Endpoint | Notes |
|---|---|---|
| Interview requests | `GET /request/my-requests` | `?status=&page=&limit=` |
| Accept / reject | `PATCH /request/accept/:requestId`, `PATCH /request/reject/:requestId` | Only works while the request is `pending`; otherwise 409. |
| Meetings | `GET /meeting-schedule/my-schedules` | `date` (YYYY-MM-DD), `time` (free text), `meetingLink`, `status` |
| Mark meeting done or cancelled | `PATCH /meeting-schedule/:id/status` | `{ status: 'completed' \| 'cancelled' }`. Only works from `scheduled`. |
| Contracts | `GET /engagement` | The bookkeeper signs when `status === 'contacted'`. |
| Contract detail | `GET /engagement/:id` | |
| Sign | `POST /engagement/:id/sign` | `{ signature: "Full Name", accepted: true }`. Signing out of turn returns 409. *(Planned: DocuSign embedded signing, §6.)* |
| Decline | `POST /engagement/:id/decline` | `{ reason? }`. Allowed while `contacted` or `bookkeeper_signed`. |

**Milestones (active engagements only).** `engagement.milestones[]` is returned with `GET /engagement/:id`: `{ _id, title, description?, dueDate?, status: pending|in_progress|done, completedAt? }`.
- `POST /engagement/:id/milestones` `{ title, description?, dueDate? }` — business or admin.
- `PATCH /engagement/:id/milestones/:milestoneId` — the business may edit any field; the **bookkeeper may only send `status`** (403 otherwise). Marking `done` stamps `completedAt`; reopening clears it.
- `DELETE /engagement/:id/milestones/:milestoneId` — business or admin.
- Any change on a non-active engagement returns 409. Deliverables use the document vault (`POST /documents` with `engagementId`, `category=deliverable`); both participants can read them.

**Engagement statuses:**
- **Flow:** `contacted` (bookkeeper signs) → `bookkeeper_signed` (business signs) → `awaiting_payment` (business pays the 10% fee) → `active` → `completed`
- **Cancelled:** `cancelled` (after a decline)
- **Payment status:** `paymentStatus` is `unpaid` or `paid`.
- **Money fields:** `projectValueCents` and `platformFeeCents` are integers. Format them on the client.

### 3.8 Messages
| Action | Endpoint | Notes |
|---|---|---|
| Inbox with unread counts | `GET /engagement/inbox/me` | Or `GET /engagement/messages/inbox`, which adds `supportThread`. |
| Thread | `GET /engagement/:id/messages?before=<messageId>` | 50 per page, newest first. **403 until the engagement is `active` and paid.** |
| Send | `POST /engagement/:id/messages` | `{ text }` (1–5000 characters) |
| Mark read | `PATCH /engagement/:id/messages/read` | `{ through: <messageId> }` |
| Unlocked contacts | `GET /engagement/:id/contacts` | Paid, active engagements only. |
| Platform support | `GET` / `POST /support/me`, `GET /support/me/unread`, `PATCH /support/me/read` (`{ through }`) | **Canonical support routes.** The older `/engagement/support/messages` routes still work and share the same data. |

### 3.9 Reviews (step 19) and settings
| Action | Endpoint |
|---|---|
| My received reviews | `GET /reviews/me`: reviews in `data` (each has `cycle`, `rating`, optional `ratings{communication,accuracy,timeliness,expertise}`), summary in `meta` `{ averageRating, totalReviews, dimensions }` |
| Check-ins I can submit now | `GET /reviews/due` returns `[{ engagementId, projectTitle, cycle }]` |
| Submit a review | `POST /reviews` with `{ engagementId, cycle?: '30_day' \| '90_day' \| 'final' (default final), rating 1–5, comment, ratings? }`. `30_day`/`90_day` open that many days after the platform fee was paid (engagement `active` or `completed`); `final` needs a `completed` engagement. One review per engagement, reviewer and cycle (409 otherwise). |
| Profile settings | `GET /user/profile`; `PUT /user/profile` (multipart: `firstName?`, `lastName?`, `phoneNumber?`, `address?`, `profilePicture?`) |
| Password | `POST /auth/change-password` |
| Notifications | §5 |

---

## 4. Business-owner journey (owner dashboard, :3001)

These sections follow proposal steps 01–13.

| Step | Endpoint | Notes |
|---|---|---|
| Dashboard | `GET /dashboard/business` | `businessStatus`, `businessName`, `activeEngagementsCount`, `pendingRequestsCount`, `upcomingMeetingsCount`, `recentMessages` |
| 02 Intake form | `POST /businesswoner` | reCAPTCHA `business_intake`. One profile per user (a second call returns 409). Fields are listed below. |
| Profile | `GET` / `PATCH /businesswoner/profile/me` | Editing doesn't reset approval. |
| 04 Admin review | (admin) | Wait for `status === 'approved'`; a notification arrives (§5). |
| 05–06 Matches | `GET /match-bookkeepers?searchTerm=&page=&limit=` | Returns 403 until approved. Each item is `{ bookkeeper, matchScore, matchedOn[] }`. |
| 07 Request an interview | `POST /request/:bookkeeperProfileId` | `{ projectTitle?, projectValue?, deadline?, note? }`. Only one active request per bookkeeper (409). |
| Requests, meetings | `GET /request/my-requests`, `GET /meeting-schedule/my-schedules` | Admin schedules the meeting after the bookkeeper accepts. |
| 09 Contract | `GET /engagement`, `POST /engagement/:id/sign` | The business signs **second**, when `status === 'bookkeeper_signed'`. |
| 10 Broker fee | `POST /engagement/:id/payment` | Only when `awaiting_payment`. Returns `{ clientSecret, paymentIntentId, amount, currency }`. Confirm it with Stripe Elements (`NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`), then poll `GET /engagement/:id` until `active`; the webhook does the activation. Returns 503 if Stripe isn't configured. |
| 11 Project | `GET /engagement/:id`, messages and contacts (§3.8) | Finish with `PATCH /engagement/:id/complete` (business or admin, from `active`). |
| 12–13 Reviews | `POST /reviews`, `GET /reviews/me` | *(Planned: 30-day and 90-day review cycles, §6.)* |
| Subscriptions | `GET /subscribe`, `POST /payment/:subscribeId`, `GET /payment/me/history` | |

**Intake fields:**
- **Required:**
  - `fullName`, `businessName`, `businessEmail`, `businessPhoneNumber`, `preferredLanguage`, `industry`, `entityType`, `businessLocation`, `supportType`, `annualSales`, `onsiteOrVirtual`, `currentSystem`, `monthlyTransactionVolume`, `businessCoaching`, `monthlyBudgetRange`
  - numbers: `yearsInBusiness`, `numberOfEmployees`
  - string arrays: `engagementTypes`, `whereDoYouStandToday`, `servicesYouAreLookingFor`
- **Optional:** `website` (URL), `interestedIn` (string array), `anythingElse`

---

## 5. Notifications (all dashboards)

The platform runs proposal step transitions as **workflow automation**. Every step notifies the people involved in the app, and sends email when someone has to act.

| Action | Endpoint |
|---|---|
| List | `GET /notifications?page=&limit=(max 50)&unreadOnly=true` returns `data[]` and `meta { page, limit, total, unread }` |
| Badge | `GET /notifications/unread-count` returns `{ unreadCount }` |
| Mark one read | `PATCH /notifications/:id/read` (you can only mark your own) |
| Mark all read | `PATCH /notifications/read-all` |

**Item shape:** `{ _id, type, title, body?, link?, data?, readAt?, createdAt }`.
- `link` is a path inside the recipient's own app. Route to it when the item is clicked.
- `type` is the event name, useful for choosing an icon.

**Notification types:**
- `bookkeeper.application_submitted`, `bookkeeper.reviewed`
- `business.reviewed`
- `assessment.scored`
- `request.created`, `request.responded`
- `meeting.scheduled`, `meeting.status_changed`, `meeting.reminder`
- `engagement.created`, `engagement.signed`, `engagement.sign_reminder`, `engagement.declined`, `engagement.payment_succeeded`, `engagement.payment_reminder`, `engagement.completed`, `engagement.message_sent`
- `support.message_sent`
- `review.created`

**Reminders** run hourly, and each one is sent only once:
- an interview reminder the **day before** and the **morning of** (by UTC date)
- a contract-signature reminder after **48 h** without a signature
- a platform-fee reminder **48 h** after both parties have signed

Notifications expire after 180 days.

---

## 5b. Document vault (bookkeeper, business, admin)

Private file storage; files are never public. All routes need a bearer token.

| Route | Notes |
|---|---|
| `POST /documents` | multipart: `file`, `title?`, `category` (`resume\|certificate\|contract\|deliverable\|invoice\|other`), `engagementId?` (caller must be on that engagement). Allowed: PDF, PNG, JPG, CSV, TXT, DOC(X), XLS(X). |
| `GET /documents` | Own documents; `?engagementId=` for a shared engagement (participants/admin); `?category=`, `page`, `limit` (max 50). Returns `data` + `meta`. |
| `POST /documents/:id/versions` | multipart `file`; appends a version. |
| `GET /documents/:id/download` | Streams the latest file, or `?version=N`. Fetch it with the bearer token as a blob. |
| `DELETE /documents/:id` | Owner or admin; removes all versions. |

Access: owner, admin, or (for engagement documents) either participant. Others get 403.

## 6. Admin dashboard (:3003)

| Area | Endpoints |
|---|---|
| Overview | `GET /dashboard/overview`; `GET /dashboard/chart?year=2026` (revenue, commission and payout per month) |
| Users | `POST /user`, `GET /user`, `GET /user/:id`, `PUT /user/:id` (**multipart**), `DELETE /user/:id` |
| Bookkeeper vetting | `GET /bookkeeper/admin/all?status=pending&searchTerm=&page=&limit=` (unredacted); `PATCH /bookkeeper/:id/review` with `{ status, rejectionReason }` (reason required when rejecting); `POST /bookkeeper/:id/cv/generate`; `POST /bookkeeper/:id/cv/refine` |
| Business approval | `GET /businesswoner?status=`, `GET /businesswoner/:id`, `PATCH /businesswoner/:id/approve`, `PATCH /businesswoner/:id/reject` |
| Assessment form builder | `POST`, `GET`, `GET :id`, `PATCH :id`, `DELETE :id` on `/admin/application-forms`; `PATCH /admin/application-forms/:id/publish` |
| Assessment submissions | `GET /admin/application-submissions`, `GET /admin/application-submissions/:id`, `PATCH …/:id/review`, `POST …/:id/evaluate-ai` (re-runs AI scoring) |
| Course builder | `POST /course`, `PATCH` / `DELETE /course/:courseId`; module, lesson, quiz and option routes (see Swagger); `GET /course/enrollments/all`; `GET /course/admin/assignments?courseId=`; `PATCH /course/admin/assignments/:id/review` |
| Certificates | `POST`, `GET`, `PUT :id`, `DELETE :id` on `/certificate` (multipart `certificateUrl`, `grade`) |
| Marketplace operations | **Order matters:** `GET /request` (or `/request/:id`) → `POST /meeting-schedule/:requestId` with `{ date, time, meetingLink, meetingNote? }` (request must be `accepted`) → `PATCH /meeting-schedule/:id/status` with `completed` → `POST /engagement` |
| Meetings | `GET /meeting-schedule`, `GET /meeting-schedule/:id`, `PATCH /meeting-schedule/:id`, `DELETE /meeting-schedule/:id` |
| Engagements | `GET /engagement`, `GET /engagement/:id`, `PATCH /engagement/:id/complete` |
| Support inbox | `GET /support/admin/inbox` (with unread counts); `GET` / `POST /support/admin/:userId`; `PATCH /support/admin/:userId/read` |
| Payments, contacts, plans | `GET /payment`, `GET /payment/:id`; `GET`, `GET :id`, `PUT :id`, `DELETE :id` on `/contact`; `POST`, `PATCH :id`, `DELETE :id` on `/subscribe` |
| CMS | `GET` / `PUT /content/admin/:slug` with `{ published, sections: [{ key, title, description?, imageUrl?, items[] }] }` |

`POST /engagement` body:
- **Required:**
  - `meetingId` (the meeting must be completed)
  - `projectTitle`, `projectDetails`, `contractText`
  - `projectValue`: USD from 5 to 9,999,999, with at most 2 decimals. The server stores cents and adds a 10% fee.
  - `businessAgreed: true`, `bookkeeperAgreed: true`
- **Optional:** `deadline`, `scopeSummary[]`, `projectFiles[]`, `timeline[]`

The admin app has no `/dashboard` route; its home is `/`.

---

## 6b. Platform services added for the admin phase

| Area | Endpoints | Notes |
|---|---|---|
| Settings | `GET /settings`, `PUT /settings` `{ platformFeePercent?, quizPassThreshold? }` (admin) | Range-checked. `platformFeePercent` (0–50, default 10) is applied to **new** contracts; `quizPassThreshold` (1–100, default 80) to every quiz submission. |
| Disputes | `POST /disputes` `{ engagementId, reason }` (participant, engagement `active`/`completed`), `GET /disputes/me`, `GET /disputes/:id`, `POST /disputes/:id/messages` `{ text }`; admin: `GET /disputes?status=`, `PATCH /disputes/:id/status` `{ status: open\|under_review }`, `POST /disputes/:id/resolve` `{ note?, refund? }` | One open dispute per person per engagement (409). `refund: true` refunds the platform fee through Stripe first, then sets the engagement `paymentStatus: "refunded"`, `status: "cancelled"` and locks contacts. If Stripe fails the dispute stays open. Admins are notified when one opens; both participants when it resolves. |
| Analytics | `GET /analytics/:report` with `report` = `funnel`, `revenue` (`?year=`), `training`, `assessments`; add `?format=csv` to download | Admin only. Every report is a flat list of rows. CSV cells starting with `= + - @` are prefixed with `'` so spreadsheets don't run them as formulas. |
| Blog and resources | Public: `GET /blog?type=&category=&q=&page=&limit=` (no body), `GET /blog/:slug` (with Markdown `body`). Admin: `GET /blog/admin/all`, `GET /blog/admin/:id`, `POST /blog`, `PATCH /blog/:id`, `DELETE /blog/:id` | Cover and resource links must be `https`. `slug` is derived from the title unless given. The website must render `body` as sanitised Markdown. |
| Newsletter | `POST /newsletter/subscribe` `{ email }` (reCAPTCHA action `newsletter`; always answers ok), `GET /newsletter/confirm?token=`, `GET /newsletter/unsubscribe?token=`; admin: `GET /newsletter/subscribers?status=&q=`, `GET /newsletter/subscribers/export?status=` (CSV), `DELETE /newsletter/subscribers/:id` | Double opt-in. The confirmation link is `${WEBSITE_URL}/newsletter/confirm?token=…`, so the website needs a page that calls the confirm endpoint. `WEBSITE_URL` defaults to the first `CORS_ORIGIN`. |
| Shortlist (business) | `GET /shortlist`, `POST /shortlist/:bookkeeperId`, `DELETE /shortlist/:bookkeeperId` | Profile ids, newest first, max 20 (409 when full). Only approved bookkeepers can be saved; saving twice is harmless. Load each profile with `GET /bookkeeper/:id` (contact details stay redacted). Compare up to 3 on the client. |
| Certificates (admin) | `POST /certificate` now needs only `bookkeeperId` and `courseId`; title, date and ID are generated | |

## 7. Coming next (planned)

These are in the approved implementation plan but **don't exist yet**. Don't build UI against them until this guide lists their routes.

| Proposal feature | Plan |
|---|---|
| Real-time chat, typing indicators, push notifications | socket.io gateway (rooms per user, engagement and support thread); REST stays the write path |
| Digital contract signing | **DocuSign** embedded signing (`/engagement/:id/signing-url`) with webhook-driven status updates; the typed signature stays as the development fallback |
| Project milestones; 30/90-day multi-dimensional reviews | milestones on the engagement; review `cycle` and per-dimension `ratings` |
| Document vault (contracts, deliverables, invoices) | `/documents` with versioning and signed downloads |
| Specialization tracks, badges, mentoring, certificate verification and renewal | LMS extensions; public `/certificate/verify/:certificateID` |
| Anti-cheating, timed and benchmarked assessments | question types, time limits, integrity events, percentile |
| Shortlist and compare candidates; AI requirement analysis and AI match explanations | owner portal + AI service |
| Refunds, disputes, commission ledger, analytics, system settings | admin finance, moderation and analytics |
| Blog and resource center, newsletter, CMS services/FAQ/site-settings | public content modules |

---

## 8. Local setup checklist

1. **Backend:**
   - Copy `.env.example` to `.env` and set `PORT=5001` and `CORS_ORIGIN=http://localhost:3000,http://localhost:3001,http://localhost:3002,http://localhost:3003`.
   - Run `npm run security:payloads` (it must pass), then `npm ci`, then `npm run start:dev`.
2. **Email:** without SMTP in `development`, verification codes are printed in the server log. Set `REQUIRE_EMAIL_VERIFICATION=false` only for demos.
3. **Stripe webhook:** run `stripe listen --forward-to localhost:5001/api/v1/webhook` and put its secret in `STRIPE_WEBHOOK_SECRET`.
4. **Admin account:** set `ADMIN_BOOTSTRAP_EMAIL` and `ADMIN_BOOTSTRAP_PASSWORD` (at least 12 characters) in `.env`, then run `node scripts/create-admin.cjs`.
5. **Hostnames:** use `localhost` everywhere. Mixing it with `127.0.0.1` is cross-site and breaks the refresh cookie.
