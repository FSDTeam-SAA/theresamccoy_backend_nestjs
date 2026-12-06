# Frontend API Integration Guide — Bookkeepers Marketplace (`theresamccoy_backend_nestjs`)

> **Version:** 3.0 — **Production Ready (All 21 Figma Screens + 3 AI Service APIs Mapped)**  
> **Swagger UI:** `http://localhost:5000/api/docs`  
> **API Base URL:** `http://localhost:5000/api/v1`

---

## 1. Global Conventions (Must Read First)

### 1.1 Authentication & Tokens
- **Access Token:** Returned by `POST /api/v1/auth/login` inside `data.accessToken`.
  - Send on every protected endpoint:
    ```http
    Authorization: Bearer <accessToken>
    ```
- **Refresh Token:** Set automatically by `POST /api/v1/auth/login` as an `httpOnly`, `sameSite: 'strict'`, `secure: true` cookie (`refreshToken`).
  - Frontend **must** enable **`credentials: 'include'` (`fetch`) / `withCredentials: true` (`axios`)** so cookies are sent on `POST /api/v1/auth/refresh` and `POST /api/v1/auth/logout`.
- **Roles:** `'bookkeeper' | 'business' | 'admin'`

### 1.2 Standard Response & Error Format
Every JSON success response is wrapped by `UtilsInterceptor`:
```json
{
  "statusCode": 200,
  "success": true,
  "message": "Human readable message",
  "meta": { "page": 1, "limit": 10, "total": 42 },
  "data": {}
}
```
Errors follow `GlobalExceptionFilter`:
```json
{
  "success": false,
  "statusCode": 400,
  "message": "Validation / Error message",
  "errorSources": [{ "path": "fieldName", "message": "Reason" }]
}
```

### 1.3 Automatic Contact Privacy Redaction
`redactContacts()` strips `email`, `phone`, `phoneNumber`, `businessEmail`, `businessPhoneNumber`, `address`, `businessLocation`, `website`, `linkedInProfile`, `uploadResume`, `uploadAssessment` from responses unless:
- Caller is `admin`, OR
- Caller is viewing their **own** profile/record, OR
- Calling `GET /api/v1/engagement/:id/contacts` **after** contract signing + Stripe payment completes.

### 1.4 Strict DTO Whitelisting
`ValidationPipe({ whitelist: true, transform: true })` strips unknown properties. Always send the exact field names listed in this guide.

---

## 2. Public & Authentication Pages (Figma Images 1–2)

### 2.1 Auth Pages (Image 1)

| Figma Page | Method & Endpoint | Auth | Request Body | Response / Behavior |
|---|---|---|---|---|
| **Sign Up / Create Account** | `POST /api/v1/auth/register` | Public | `{ firstName, lastName, email, password, role }` (`role`: `'bookkeeper' \| 'business'`, min password `6`) | Returns created `user` |
| **Sign In** | `POST /api/v1/auth/login` | Public | `{ email, password }` | Returns `{ accessToken, user }` + sets `refreshToken` cookie |
| **Auto Refresh (on 401)** | `POST /api/v1/auth/refresh` | Cookie | *(none)* | Returns `{ accessToken }` |
| **Forgot Password** | `POST /api/v1/auth/forgot-password` | Public | `{ email }` | Sends 6-digit OTP to email |
| **Verify OTP** | `POST /api/v1/auth/verify` | Public | `{ email, otp }` | Verifies OTP |
| **Reset Password** | `POST /api/v1/auth/reset-password` | Public | `{ email, newPassword }` | Resets password → show success screen |
| **Log Out (Sidebar)** | `POST /api/v1/auth/logout` | Public | *(none)* | Clears `refreshToken` cookie; clear local token |

### 2.2 Public Marketing & Marketplace Pages (Image 2)

| Figma Page | Method & Endpoint | Auth | Query / Body | Notes |
|---|---|---|---|---|
| **Find a Bookkeeper / Directory** | `GET /api/v1/bookkeeper` | Public | `?searchTerm=&firstName=&lastName=&city=&state=&zipCode=&page=1&limit=10&sortBy=createdAt&sortOrder=desc` | Returns **only `approved`** bookkeepers for public/non-admin callers; private contacts redacted |
| **Bookkeeper Public Profile** | `GET /api/v1/bookkeeper/:id` | Public | `:id` = Bookkeeper `_id` | Returns public profile, skills, certifications, portfolio, `generatedCv` |
| **Public Profile Reviews** | `GET /api/v1/reviews/user/:userId` | Public | `:userId` = Bookkeeper's `userId` (User `_id`) | Returns `{ data, summary: { averageRating, totalReviews } }` with `engagementId.projectTitle` |
| **Contact Us** | `POST /api/v1/contact` | Public | `{ fullName, email, phoneNumber?, message? }` | Saves contact inquiry |
| **Subscription / Pricing Plans** | `GET /api/v1/subscribe` | Public | `?searchTerm=&planName=&page=1&limit=10` | Lists plans |

---

## 3. Bookkeeper Portal (Figma Images 3–19)

### 3.1 Dashboard Overview (Image 3)
- **Endpoint:** `GET /api/v1/dashboard/bookkeeper` (`bookkeeper`)
- **Returns in a single call:**
  - `bookkeeperId`, `marketplaceStatus`, `availability`, `vettingStatus`
  - `assessmentScore` (from AI evaluation)
  - `profileCompletion`: `{ percentage, checklist: { workExperience, certifications, portfolioSamples, hourlyRateSet } }`
  - `trainingProgress`: `{ enrolledCourses, completedCourses, totalLessons, completedLessons, remainingLessons, percentage }`
  - `assessments`: `[{ formId, title, status, score }]`
  - `activeProjectsCount`, `pendingRequestsCount`
  - `recentMessages`: latest 5 messages across active engagements

---

### 3.2 Profile & Skills — View, Edit & AI CV (Images 4–5)

| Figma UI Action | Method & Endpoint | Auth | Payload / Notes |
|---|---|---|---|
| **View Profile & Skills** | `GET /api/v1/bookkeeper/profile/me` | `bookkeeper` | Returns full Bookkeeper profile, `userId`, `generatedCv`, `assessmentHighlights`, `ownWordsQuote`, `workHistory` |
| **Edit & Save Profile & Skills** | `PATCH /api/v1/bookkeeper/profile/me` | `bookkeeper` | `multipart/form-data` (fields below) |
| **AI Generate Vetted CV** *(AI API)* | `POST /api/v1/bookkeeper/profile/me/cv/generate` | `bookkeeper` | Empty body `{}` → calls AI `/api/v1/cv/generate`, stores & returns `{ bookkeeperId, cvGeneratedAt, generatedCv }` |
| **AI Refine CV Section** *(AI API)* | `POST /api/v1/bookkeeper/profile/me/cv/refine` | `bookkeeper` | `{ scope, index?, instruction, cv? }` → calls AI `/api/v1/cv/refine`, updates & returns `{ bookkeeperId, cvGeneratedAt, generatedCv }` |

#### `PATCH /api/v1/bookkeeper/profile/me` (`multipart/form-data`)
- **Text fields (all optional):** `firstName`, `lastName`, `email`, `phoneNumber`, `city`, `state`, `professionalTitle`, `profileTagline`, `professionalBio`, `education`, `lastEducationalQualification`, `industryExperience`, `assessmentProvider`, `ownWordsQuote`, `ownWordsContext`, `hourlyRate`, `projectsCompleted`, `yearsOfExperience`, `availability`
- **JSON-stringified array fields:**
  - `languages`: `'["English","Mandarin"]'`
  - `skills`: `'["Inventory Reconciliation","Month-end Close"]'`
  - `specializations`: `'["QuickBooks","Payroll"]'`
  - `assessmentHighlights`: `'["Overall assessment score: 72.22"]'`
  - `certifications`: `'[{"title":"Xero Certified Advisor","issuer":"Xero","year":2021,"documentUrl":"..."}]'`
  - `portfolio`: `'[{"title":"DTC Fashion Brand","description":"...","department":"E-commerce & Retail","fileUrl":"..."}]'`
  - `workHistory`: `'[{"title":"Senior Bookkeeper","industry":"Retail","employmentType":"Part-Time","workMode":"Remote","startYear":2021,"endYear":2025,"isCurrent":false,"description":"..."}]'`
- **File fields:**
  - `profilePicture` (single image)
  - `uploadResume` (single PDF/DOCX)
  - `uploadCoverLetter` (single PDF/DOCX)
  - `portfolioFiles` (PDFs in same index order as `portfolio`)
  - `certificateDocuments` (PDFs in same index order as `certifications`)

#### Valid `scope` values for `POST .../cv/refine`
`full` | `headline` | `chips` | `summary` | `coreCompetencies` | `assessment` | `industriesServed` | `experience` | `ownWords` | `education`

---

### 3.3 Bookkeeper Onboarding Wizard (5 Steps — Images 12–14) & Single-Page Application (Images 15–16)

#### Option A: 5-Step Onboarding Wizard (Images 12–14)
Save `data._id` (`bookkeeperId`) returned from Step 1 for Steps 2–5:

| Step | Method & Endpoint | Auth | Payload (Exact DTO Field Names) |
|---|---|---|---|
| **1. Personal Info** | `POST /api/v1/bookkeeper` | `bookkeeper` | JSON: `{ firstName, lastName, email, phoneNumber, city, state, zipCode, linkedInProfile }` |
| **2. Experience** | `POST /api/v1/bookkeeper/:id/experience` | `bookkeeper` | JSON: `{ experience, highestBookkeeperCredential, resentEmployer, industryExperience, bookkeeperBackground }` *(note: `resentEmployer`)* |
| **3. Skills** | `POST /api/v1/bookkeeper/:id/skills` | `bookkeeper` | JSON: `{ quiceBooksOnline, quickBooksDesktop, xero, freshBooks, waveAccounting, excelSheets, billMemo, gusto, aiTools, bookkeepingselect: string[], specialyTrackInterest }` *(note: `quiceBooksOnline`, `billMemo`, `specialyTrackInterest`)* |
| **4. Assessment & Resume** | `POST /api/v1/bookkeeper/:id/assessment` | `bookkeeper` | `multipart/form-data`: `downloadAssessment?`, `uploadResume` (file), `uploadAssessment` (file) |
| **5. Availability & Rate** | `POST /api/v1/bookkeeper/:id/availability` | `bookkeeper` | JSON: `{ workArrangement, engagmentType, availabilityDays: string[], hourRateRange, mountlyInterest, referralSourse, referralName, additionalNote }` *(note: `engagmentType`, `mountlyInterest`, `referralSourse`)* |

#### Option B: Single-Page Application Form (Images 15–16)
- If the bookkeeper profile doesn't exist yet, create it with `POST /api/v1/bookkeeper` and then submit the remaining fields + `uploadResume`, `uploadCoverLetter`, `specializations`, `lastEducationalQualification`, `certifications`, `certificateDocuments` via `PATCH /api/v1/bookkeeper/profile/me`.
- To view existing status/application: `GET /api/v1/bookkeeper/profile/me`.

---

### 3.4 Skills Assessment Form + AI Evaluation (Images 6 left, 7–11)

| Figma UI Action | Method & Endpoint | Auth | Notes |
|---|---|---|---|
| **Assessments List Page** (Image 6 left) | `GET /api/v1/applications/forms` | `bookkeeper` | Returns all published active forms (`_id`, `title`, `description`, `sectionsCount`, `questionsCount`, `mySubmission: { _id, status, score, submittedAt } \| null`) |
| **Open Assessment Form** | `GET /api/v1/applications/form/:formId` | `bookkeeper` | Returns sections & questions (`text`, `textarea`, `number`, `select`, `radio`, `checkbox`, `sub_question`, `table`) |
| **Load Saved Draft / Results** | `GET /api/v1/applications/my/:formId` | `bookkeeper` | Returns draft or evaluated submission (`score`, `calculationResult`) |
| **Save Draft / Autosave** | `POST /api/v1/applications/save` | `bookkeeper` | `{ candidateName, date, positionName, time, formId, answers: [{ questionId, value?, subAnswers?, tableAnswers? }] }` |
| **Submit Assessment + AI Scoring** *(AI API)* | `PATCH /api/v1/applications/:submissionId/submit` | `bookkeeper` | Submits answers, automatically calls AI `POST /api/v1/assessment/evaluate`, saves `score` + full breakdown (`scores.skill_areas`, `question_results`, `skill_gaps`, `core_competencies`, `skills_assessment_highlights`, `professional_summary`, `in_her_own_words`), and syncs highlights to Bookkeeper profile |

---

### 3.5 Courses, Video Player, My Notes, Quiz & Assignments (Images 6 right, 7–10 right)

| Figma Feature | Method & Endpoint | Auth | Payload / Notes |
|---|---|---|---|
| **My Courses + Progress Stats** (Image 6 right) | `GET /api/v1/course/my/all` | `bookkeeper` | Enrolled published courses with `progress`, `totalLessons`, `completedLessons`, `progressPercentage` |
| **Browse All Published Courses** | `GET /api/v1/course` | Any logged-in | `?searchTerm=&page=1&limit=10` |
| **Enroll in Course** | `POST /api/v1/course/:courseId/enroll` | `bookkeeper` | — |
| **Course Details (Modules, Lessons, Resources)** | `GET /api/v1/course/:courseId` | Any logged-in | `modules[].lessons[]` (`video`, `resource`, `resources[]`, `thumbnail`, `durationMinutes`, `assignmentTitle`, `assignmentInstructions`, `assignmentDueDate`, `quizzes`) |
| **Course Progress** | `GET /api/v1/course/:courseId/progress` | `bookkeeper` | `{ progress: { completedLessonIds, currentLessonId, lessonNotes, quizAttempts }, totalLessons, completedLessons, percentage }` |
| **Mark Lesson Complete** | `POST /api/v1/course/:courseId/lesson/:lessonId/complete` | `bookkeeper` | Sequential (earlier lessons must be completed first) |
| **Load Lesson `My Notes`** (Image 7) | `GET /api/v1/course/:courseId/lesson/:lessonId/note` | `bookkeeper` | Returns `{ lessonId, note, updatedAt }` |
| **Save Lesson `My Notes`** (Image 7) | `PUT /api/v1/course/:courseId/lesson/:lessonId/note` | `bookkeeper` | JSON: `{ note }` |
| **Submit Quiz (`Take Quiz`)** (Image 7–8) | `POST /api/v1/course/:courseId/lesson/:lessonId/quiz/submit` | `bookkeeper` | JSON: `{ answers: [{ quizId, answer }] }` (pass threshold 80%; also `GET /api/v1/course/:courseId/quiz-attempts/me`) |
| **Upload Assignment** (Image 8–9) | `POST /api/v1/course/:courseId/lesson/:lessonId/assignment` | `bookkeeper` | `multipart/form-data` with field `file` |
| **My Assignment Submissions** | `GET /api/v1/course/:courseId/submissions/me` | `bookkeeper` | — |

---

### 3.6 Certificates (Image 17 left)

| Figma UI Action | Method & Endpoint | Auth | Notes |
|---|---|---|---|
| **List Earned Certificates** | `GET /api/v1/certificate` | `bookkeeper` | `?title=&searchTerm=&page=1&limit=10`. Populates `courseId` (`name`, `instructor`) & returns `title`, `issueDate`, `grade`, `certificateID`, `certificateUrl`, `status` |
| **View Single Certificate / Download PDF** | `GET /api/v1/certificate/:id` | `bookkeeper` | Use `data.certificateUrl` for PDF download/preview |

---

### 3.7 Engagement Table & Contract Details (Images 17 middle & 18)

| Figma UI Action | Method & Endpoint | Auth | Notes |
|---|---|---|---|
| **Engagement Table** (Image 17) | `GET /api/v1/engagement` | `bookkeeper` / `business` / `admin` | Populates `businessId` & `bookkeeperId` (`firstName`, `lastName`, `profilePicture`), `projectTitle`, `projectValueCents`, `deadline`, `status`, `paymentStatus`, `createdAt`, `completedAt` |
| **Contract Signing Details (`View`)** (Image 18) | `GET /api/v1/engagement/:id` | `bookkeeper` / `business` / `admin` | Returns `projectTitle`, `projectDetails`, `contractText`, `scopeSummary`, `projectFiles`, `timeline`, `deadline`, `projectValueCents`, `status` |
| **Add e-Signature & Accept** | `POST /api/v1/engagement/:id/sign` | `bookkeeper` / `business` | JSON: `{ signature: "Sarah Chen", accepted: true }` |
| **Decline Contract** | `POST /api/v1/engagement/:id/decline` | `bookkeeper` / `business` | Optional JSON: `{ reason? }` → sets `status: 'cancelled'` |
| **Complete Engagement** | `PATCH /api/v1/engagement/:id/complete` | `business` / `admin` | Marks active engagement `'completed'` |

---

### 3.8 Requests — Interview, Contract Signing & Meeting Link Tabs (Images 17 right & 18)

| Tab / Action | Method & Endpoint | Auth | Payload / Notes |
|---|---|---|---|
| **Tab 1: Interview Requests** | `GET /api/v1/request/my-requests` | `bookkeeper` / `business` | `?searchTerm=&status=&page=1&limit=10` (`projectTitle`, `projectValue`, `deadline`, `note`, `status`) |
| **Accept & Schedule** | `PATCH /api/v1/request/accept/:requestId` | `bookkeeper` | — |
| **Reject** | `PATCH /api/v1/request/reject/:requestId` | `bookkeeper` | — |
| **Tab 2: Contract Signing** | `GET /api/v1/engagement` | `bookkeeper` / `business` | Filter `status === 'contacted'` (bookkeeper) or `'bookkeeper_signed'` (business); `View` → `GET /api/v1/engagement/:id`; `Sign` → `POST /api/v1/engagement/:id/sign` |
| **Tab 3: Meeting Link** | `GET /api/v1/meeting-schedule/my-schedules` | `bookkeeper` / `business` | `?searchTerm=&status=&page=1&limit=10` (`date`, `time`, `meetingLink`, `meetingNote`, `status`) |
| **Mark Meeting Status** | `PATCH /api/v1/meeting-schedule/:id/status` | `bookkeeper` / `business` / `admin` | `{ status }` |

---

### 3.9 Messages (Image 19 left)

| Figma UI Action | Method & Endpoint | Auth | Payload / Notes |
|---|---|---|---|
| **Left Sidebar Conversations** | `GET /api/v1/engagement/messages/inbox` | `bookkeeper` / `business` / `admin` | Returns `{ supportThread: { title: 'Platform Support', lastMessage }, engagements: [{ engagementId, projectTitle, otherParty, lastMessage }] }` |
| **Load Engagement Chat Thread** | `GET /api/v1/engagement/:id/messages` | `bookkeeper` / `business` | `?before=<messageId>` cursor pagination (latest 50). Unlocked after payment (`status: 'active'`). |
| **Send Engagement Message** | `POST /api/v1/engagement/:id/messages` | `bookkeeper` / `business` | `{ text }` |
| **Load `Platform Support` Thread** | `GET /api/v1/engagement/support/messages` | `bookkeeper` / `business` / `admin` | Admin can pass `?userId=<userId>` |
| **Send `Platform Support` Message** | `POST /api/v1/engagement/support/messages` | `bookkeeper` / `business` / `admin` | `{ text }` (Admin passes `?userId=<userId>`) |
| **Unlocked Participant Contacts** | `GET /api/v1/engagement/:id/contacts` | `bookkeeper` / `business` | Returns unlocked email & phone for paid active engagement |

---

### 3.10 Reviews & Settings (Image 19 middle & right)

| Figma Page | Method & Endpoint | Auth | Payload / Notes |
|---|---|---|---|
| **Reviews Page** | `GET /api/v1/reviews/user/:userId` | Public | Returns `{ data, summary: { averageRating, totalReviews } }` with populated `reviewerId` and `engagementId.projectTitle` |
| **Submit Review** | `POST /api/v1/reviews` | `business` / `bookkeeper` | `{ engagementId, rating (1–5), comment }` (after engagement `completed`) |
| **Settings → Profile** | `GET /api/v1/user/profile`<br>`PUT /api/v1/user/profile` | Any logged-in | `PUT` uses `multipart/form-data` (`firstName?`, `lastName?`, `phoneNumber?`, `address?`, `profilePicture?`) |
| **Settings → Password** | `POST /api/v1/auth/change-password` | Any logged-in | `{ oldPassword, newPassword }` |

---

## 4. Business Owner Portal (Figma Image 20)

| Figma Screen / Flow | Method & Endpoint | Auth | Notes |
|---|---|---|---|
| **Business Dashboard Overview** | `GET /api/v1/dashboard/business` | `business` | `businessStatus`, `businessName`, `activeEngagementsCount`, `pendingRequestsCount`, `upcomingMeetingsCount`, `recentMessages` |
| **Business Onboarding Questionnaire** | `POST /api/v1/businesswoner` | `business` | Full business intake JSON |
| **My Business Profile** | `GET /api/v1/businesswoner/profile/me`<br>`PATCH /api/v1/businesswoner/profile/me` | `business` | View / update business profile |
| **Matched Bookkeepers** | `GET /api/v1/match-bookkeepers` | `business` | `?searchTerm=&page=1&limit=10` (requires business `status === 'approved'`) |
| **Send Interview Request** | `POST /api/v1/request/:bookkeeperId` | `business` | Optional JSON body: `{ projectTitle?, projectValue?, deadline?, note? }` |
| **Requests / Meetings / Contracts / Inbox / Reviews / Settings** | Same endpoints as Sections 3.7–3.10 | `business` | — |
| **Pay 10% Platform Fee (Stripe)** | `POST /api/v1/engagement/:id/payment` | `business` | Returns `{ clientSecret, paymentIntentId, amount, currency }` → confirm via Stripe Elements; webhook activates engagement |
| **Subscription Checkout** | `POST /api/v1/payment/:subscribeId` | `user` / `business` / `bookkeeper` | Returns Stripe `{ clientSecret, paymentIntentId, amount }` |

---

## 5. Admin Dashboard (Figma Image 21)

| Admin Feature | Method & Endpoint | Notes |
|---|---|---|
| **Overview & Revenue Chart** | `GET /api/v1/dashboard/overview`, `GET /api/v1/dashboard/chart?year=2026` | — |
| **User Management** | `GET/POST /api/v1/user`, `PUT/DELETE /api/v1/user/:id` | — |
| **Bookkeeper Vetting + AI CV** | `GET /api/v1/bookkeeper?status=pending`, `PATCH /api/v1/bookkeeper/:id/review`, `POST /api/v1/bookkeeper/:id/cv/generate`, `POST /api/v1/bookkeeper/:id/cv/refine` | Admin sees all statuses; can generate/refine bookkeeper AI CV |
| **Business Owner Approval** | `GET /api/v1/businesswoner`, `PATCH /api/v1/businesswoner/:id/approve`, `PATCH /api/v1/businesswoner/:id/reject` | — |
| **Assessment Form Builder** | `POST/GET/PATCH/DELETE /api/v1/admin/application-forms`, `PATCH /api/v1/admin/application-forms/:id/publish` | — |
| **Assessment Submissions + AI Evaluate** | `GET /api/v1/admin/application-submissions`, `GET /api/v1/admin/application-submissions/:id`, `PATCH /api/v1/admin/application-submissions/:id/review`, `POST /api/v1/admin/application-submissions/:id/evaluate-ai` | `evaluate-ai` runs/re-runs AI scoring |
| **Course Builder** | `POST/PATCH/DELETE /api/v1/course`, `.../module`, `.../lesson`, `.../quiz`, `.../option`, `GET /api/v1/course/enrollments/all` | — |
| **Certificates** | `GET /api/v1/certificate`, `POST/PUT/DELETE /api/v1/certificate` | Supports `grade` + `certificateUrl` file |
| **Requests, Meetings & Engagements** | `GET /api/v1/request`, `POST /api/v1/meeting-schedule/:requestId`, `POST /api/v1/engagement` | `POST /engagement` supports `deadline`, `scopeSummary`, `projectFiles`, `timeline` |
| **Support Inbox, Payments, Contacts, Plans** | `GET/POST /api/v1/engagement/support/messages?userId=...`, `GET /api/v1/payment`, `GET /api/v1/contact`, `POST/PATCH/DELETE /api/v1/subscribe` | — |

---

## 6. Environment Variables for AI Service
Add to `.env` (optional — defaults shown):
```env
AI_SERVICE_URL=https://ai.bookkeepersmarketplace.store
AI_SERVICE_TIMEOUT_MS=45000
```
