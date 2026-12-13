# Learning platform and billing: API contract

Everything below is under `/api/v1`. Responses are `{ message, data }` (lists too). Auth is the same access token as
the rest of the API. Money is USD.

## Lessons (`/course`)
Lesson create/update are multipart (`POST /course/:courseId/module/:moduleId/lesson`, `PATCH /course/:courseId/lesson/:lessonId`).
New optional text fields:

| Field | Meaning |
|---|---|
| `body` | Lesson text, **Markdown**, ≤ 50,000 chars. Render with the safe Markdown renderer (website `src/lib/markdown.tsx`), never as HTML. |
| `videoUrl` | Pasted **YouTube or Vimeo** https link. Empty string removes it. Anything else → 400 "Video links must be YouTube or Vimeo (https)". |
| `resources` | **JSON string** (multipart): `[{"name":"Template","url":"https://…"}]`, ≤ 20, https only. Replaces the list. |

Lessons returned to learners now carry `body`, `videoUrl`, `videoEmbedUrl`, `resources[]` (existing `video` = uploaded file,
`resource` = one uploaded file). **Players must iframe `videoEmbedUrl` only** (it is on `youtube-nocookie.com` or
`player.vimeo.com`); prefer the uploaded `video` file if both exist. Pages that embed need CSP `frame-src https://www.youtube-nocookie.com https://player.vimeo.com`.

Course fields: `validityMonths` (0–120, 0 = certificates never expire; multipart/JSON create & update).

## Paid courses
- `POST /course/:courseId/checkout` (bookkeeper) → `{ clientSecret, paymentIntentId, amount }`. Confirm the card with Stripe.js
  (`stripe.confirmPayment`, same components as the owner app's platform-fee payment). **Enrolment is created by Stripe's
  webhook**, not the browser: after confirmation poll `GET /course/enrollments/me` (or `/course/:id/progress`) every 2 s for
  up to ~30 s until the course appears, then show "You're enrolled".
- Errors: 400 course is free; 404 not published; 409 already enrolled; 503 payments not configured.
- `POST /course/:courseId/enroll` still enrolls **free** courses; for paid ones it returns 409 "pay first".

## Certificates (`/certificate`)
- `GET /certificate` (bookkeeper) items now include `expiresAt?`, `renewedAt?`. Status in the UI:
  none → "Never expires"; `expiresAt` in the past → **Expired**; within 60 days → **Expiring**; else **Valid**.
- `POST /certificate/:id/renew` (bookkeeper) → `{ courseId }`. Allowed from 60 days before expiry, and after. It resets the
  learner's progress and quiz attempts for the course; completing the course again renews the **same** certificate.
  409 "Renewal opens 60 days before the certificate expires" otherwise. After success navigate to the course.
- `GET /certificate/verify/:id` (public) → `{ valid, status: "valid"|"expiring"|"expired", expiresAt|null, kind?: "track", certificateID, title, holderName, courseName, instructor, issueDate }`.
  `valid` means **genuine**; show `status` separately (an expired certificate is genuine but out of date).
  IDs: `TBM-2026-XXXXXXXX` (course), `TBM-TRK-2026-XXXXXXXX` (track; `kind: "track"`, `courseName` = track name).

## Specialization tracks (`/track`)
Bookkeeper:
- `GET /track/me` → `[{ _id, name, description, photo, capstoneFormId, progress, completed, certificateID, completedAt }]`
- `GET /track/me/:id` → the same plus `courses: [{ courseId, certificate: null|"valid"|"expiring"|"expired", done, course: { name, description, level, price, photo, instructor } }]`
- `progress`: `{ steps, completedCourses, totalCourses, capstonePending, percentage, complete }`.
  A course counts when the learner holds a non-expired certificate for it. `capstonePending` = an assessment (`capstoneFormId`,
  taken in the assessments area) must still be approved. The credential is issued automatically when complete.
Public: `GET /track/public` → `[{ _id, name, description, photo, courseIds: [{ _id, name, level }] }]`.
Admin (`admin` role): `GET /track/admin`, `POST /track/admin`, `PATCH /track/admin/:id`, `DELETE /track/admin/:id`,
`GET /track/admin/:id/completions`. Body (multipart, optional `photo` file): `name`, `description`, `courseIds[]` (ordered, ≤ 20, must be
published when `status = "published"`), `capstoneFormId` (or `null` to remove), `status: draft|published`. Send `courseIds` as repeated
form fields or JSON per the existing course forms.

## Mentoring (`/mentoring`)
Session: `{ _id, mentorName, startsAt, durationMinutes, topic?, meetingLink?, status: open|booked|completed|cancelled, bookedBy?, bookedAt?, notes? }`.
Bookkeeper:
- `GET /mentoring/slots` → future open slots (**no `meetingLink`**).
- `POST /mentoring/slots/:id/book` → booked session. 409 messages to show: "This slot is no longer available", "This slot was just taken",
  "You can hold at most N upcoming mentoring sessions", "This overlaps another session you have booked".
- `GET /mentoring/me` → my booked/completed sessions **with** `meetingLink`.
- `POST /mentoring/:id/cancel` → 409 "Sessions can be cancelled up to N hours before they start" when too late.
Admin: `GET /mentoring/admin?status=`, `POST /mentoring/admin` `{ mentorName, startsAt (ISO, future), durationMinutes? 15–240, topic?, meetingLink? (https) }`,
`PATCH /mentoring/admin/:id` (time only while `open`), `DELETE /mentoring/admin/:id` (open only),
`POST /mentoring/admin/:id/cancel {notes?}`, `POST /mentoring/admin/:id/complete {notes?}`.
Limits come from admin settings `mentoringMaxUpcoming` and `mentoringCancelHours`.

## Subscriptions and payments
- Plans (`/subscribe`): new `durationDays` (0 = one-off, never lapses). Create/update bodies accept it.
- `POST /payment/:subscribeId` (business, bookkeeper) → `{ clientSecret, paymentIntentId, amount }` (unchanged). 400 "You already have this subscription"
  only while the earlier purchase is still active.
- `GET /payment/me/active` → my active purchases `[{ _id, amount, status, expiresAt?, createdAt, subscribe: { planName, price, features, durationDays } }]`.
- `GET /payment/me/history` → all my payments (existing). Payments now have `expiresAt?`.
- `GET /payment/active` (admin) → current subscribers `[{ …, user: { firstName, lastName, email, role }, subscribe: { planName, price, durationDays }, expiresAt? }]`.
- As with course checkout, the Stripe webhook activates the purchase: after confirming the card, poll `GET /payment/me/active` until it appears.

## Commission and broker-fee ledger (admin)
`GET /analytics/fees` (+ `?format=csv` download). Optional `from`, `to` (ISO dates, filter on the business signing date), `paymentStatus=unpaid|paid|refunded`.
Rows (≤ 1,000, newest first): `engagementId, project, business, bookkeeper, status, paymentStatus, projectValue, platformFee, feePercent, signedAt, paidAt, refundedFee`.
Totals are computed client-side (sum `platformFee` where `paymentStatus = paid`, `refundedFee`, etc.).

## Admin settings (generic `/settings` list)
New numeric keys appear automatically in the settings screen: `mentoringMaxUpcoming`, `mentoringCancelHours`, `reminderSignatureHours`,
`reminderPaymentHours`, `reminderReviewDue`, `reminderCertificateDays`, `reminderMentoringHours`, plus the earlier assessment keys.
A value of 0 turns the matching reminder off.

## Notifications (bell)
New types: `mentoring.booked`, `mentoring.cancelled`, `mentoring.reminder`, `certificate.expiring`, `track.completed`, `review.due`, `payment.disputed`
(admin). Each has `link` set to the relevant dashboard path (`/dashboard/mentoring`, `/dashboard/certificates`, `/mentoring`, `/payments`…), so the
bell works without changes if those routes exist.
