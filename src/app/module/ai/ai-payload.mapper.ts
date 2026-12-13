import { Types } from 'mongoose';
import { ApplicationForm } from '../application/entities/application-form.entity';
import { ApplicationSubmission } from '../application/entities/application-submission.entity';
import { Bookkeeper } from '../bookkeeper/entities/bookkeeper.entity';
import {
  AiBookkeeperProfilePayload,
  AiEvaluateAssessmentRequest,
  AiEvaluateAssessmentResponse,
  AiQuestionAnswerItem,
  AiWorkHistoryItem,
} from './ai.types';

const IGNORED_VALUES = new Set(['none', 'no', 'n/a', 'na', 'null', '']);

export const SOFTWARE_LABELS: ReadonlyArray<
  readonly [field: keyof Bookkeeper, label: string]
> = [
  ['quiceBooksOnline', 'QuickBooks Online'],
  ['quickBooksDesktop', 'QuickBooks Desktop'],
  ['xero', 'Xero'],
  ['freshBooks', 'FreshBooks'],
  ['waveAccounting', 'Wave Accounting'],
  ['excelSheets', 'Excel'],
  ['billMemo', 'Bill.com'],
  ['gusto', 'Gusto'],
];

export function splitList(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value
      .map((item) => (typeof item === 'string' ? item.trim() : ''))
      .filter(Boolean);
  }
  if (typeof value === 'string') {
    return value
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return [];
}

export function parseYearsExperience(
  bookkeeper?: Partial<Bookkeeper> | null,
): number {
  if (
    typeof bookkeeper?.yearsOfExperience === 'number' &&
    Number.isFinite(bookkeeper.yearsOfExperience)
  ) {
    return bookkeeper.yearsOfExperience;
  }
  if (typeof bookkeeper?.experience === 'string') {
    const match = bookkeeper.experience.match(/\d+(\.\d+)?/);
    if (match) {
      const parsed = Number(match[0]);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return 0;
}

function hasSkillValue(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  return !IGNORED_VALUES.has(value.trim().toLowerCase());
}

export function collectSoftwareSkills(
  bookkeeper?: Partial<Bookkeeper> | null,
): string[] {
  if (!bookkeeper) return [];
  const collected = new Set<string>();
  for (const [field, label] of SOFTWARE_LABELS) {
    if (hasSkillValue(bookkeeper[field])) {
      collected.add(label);
    }
  }
  for (const tool of splitList(bookkeeper.aiTools)) {
    collected.add(tool);
  }
  for (const skill of splitList(bookkeeper.skills)) {
    collected.add(skill);
  }
  return Array.from(collected);
}

function resolveOptionLabel(
  options: Array<{ label: string; value: string }>,
  rawValue: unknown,
): string {
  const normalized = Array.isArray(rawValue) ? rawValue[0] : rawValue;
  if (normalized === null || normalized === undefined) return '';
  const strVal = String(normalized).trim();
  const matched = options.find(
    (opt) => opt.value === strVal || opt.label === strVal,
  );
  return matched ? matched.label : strVal;
}

export function buildQuestionAnswers(
  form: Pick<ApplicationForm, 'sections'>,
  submission: Pick<ApplicationSubmission, 'answers'>,
): AiQuestionAnswerItem[] {
  const answerMap = new Map(
    (submission.answers ?? []).map((ans) => [String(ans.questionId), ans]),
  );

  const items: AiQuestionAnswerItem[] = [];

  for (const section of form.sections ?? []) {
    for (const question of section.questions ?? []) {
      const qId = String((question as { _id?: Types.ObjectId })._id ?? '');
      const userAnswer = answerMap.get(qId);

      if (question.options && question.options.length > 0) {
        const optionLabels = question.options.map((o) => o.label || o.value);
        const selected = resolveOptionLabel(
          question.options,
          userAnswer?.value,
        );
        if (selected) {
          items.push({
            question: question.title,
            options: optionLabels,
            selected_option: selected,
          });
        }
      }

      if (question.subQuestions && question.subQuestions.length > 0) {
        const subMap = new Map(
          (userAnswer?.subAnswers ?? []).map((sub) => [
            String(sub.subQuestionId),
            sub,
          ]),
        );
        for (const sub of question.subQuestions) {
          if (!sub.options || sub.options.length === 0) continue;
          const subId = String((sub as { _id?: Types.ObjectId })._id ?? '');
          const subAns = subMap.get(subId);
          const selected = resolveOptionLabel(sub.options, subAns?.value);
          if (selected) {
            items.push({
              question: sub.question,
              options: sub.options.map((o) => o.label || o.value),
              selected_option: selected,
            });
          }
        }
      }
    }
  }

  return items;
}

const NOT_PROVIDED = 'Not provided';

/**
 * The AI service accepts only "full_time" | "part_time"; bookkeepers pick from
 * Hourly / Project-based / Monthly retainer / Part-time / Full-time.
 */
export function toEmploymentType(value?: string): 'full_time' | 'part_time' {
  return /full/i.test(value ?? '') ? 'full_time' : 'part_time';
}

export function buildAssessmentEvaluatePayload(params: {
  userId: string;
  submission: ApplicationSubmission;
  form: ApplicationForm;
  bookkeeper?: Partial<Bookkeeper> | null;
}): AiEvaluateAssessmentRequest {
  const { userId, submission, form, bookkeeper } = params;

  const certList = (bookkeeper?.certifications ?? [])
    .map((c) => c.title)
    .filter(Boolean);
  if (bookkeeper?.highestBookkeeperCredential) {
    certList.unshift(bookkeeper.highestBookkeeperCredential);
  }

  return {
    candidate_id: String(userId),
    candidate_name:
      submission.candidateName ||
      [bookkeeper?.firstName, bookkeeper?.lastName].filter(Boolean).join(' ') ||
      'Candidate',
    application_data: {
      professional_title:
        bookkeeper?.professionalTitle ||
        submission.positionName ||
        'Bookkeeper',
      years_experience: parseYearsExperience(bookkeeper),
      industries_served: splitList(bookkeeper?.industryExperience),
      // The AI service rejects blank text fields; send a neutral placeholder.
      professional_experience:
        bookkeeper?.bookkeeperBackground ||
        bookkeeper?.professionalBio ||
        NOT_PROVIDED,
      software_skills: collectSoftwareSkills(bookkeeper),
      certifications: Array.from(new Set(certList)),
      education:
        bookkeeper?.education ||
        bookkeeper?.educationalQualification ||
        NOT_PROVIDED,
      availability: bookkeeper?.availability || NOT_PROVIDED,
      employment_type: toEmploymentType(bookkeeper?.engagmentType),
    },
    question_answer: buildQuestionAnswers(form, submission),
  };
}

export function buildBookkeeperAiProfilePayload(
  bookkeeper: Partial<Bookkeeper> & { _id?: Types.ObjectId | string },
  latestEvaluation?: Partial<AiEvaluateAssessmentResponse> | null,
): AiBookkeeperProfilePayload {
  const workHistory: AiWorkHistoryItem[] = (bookkeeper.workHistory ?? []).map(
    (item) => ({
      title: item.title || '',
      industry: item.industry || '',
      employmentType: item.employmentType || '',
      workMode: item.workMode || '',
      startYear: Number(item.startYear) || 0,
      endYear: item.endYear !== undefined ? Number(item.endYear) : 0,
      isCurrent: Boolean(item.isCurrent),
      description: item.description || '',
    }),
  );

  const assessmentHighlights =
    bookkeeper.assessmentHighlights &&
    bookkeeper.assessmentHighlights.length > 0
      ? bookkeeper.assessmentHighlights
      : (latestEvaluation?.skills_assessment_highlights ?? []);

  const ownWordsQuote =
    bookkeeper.ownWordsQuote ||
    latestEvaluation?.in_her_own_words ||
    bookkeeper.bookkeeperBackground ||
    '';

  return {
    _id: String(bookkeeper._id ?? ''),
    firstName: bookkeeper.firstName || '',
    lastName: bookkeeper.lastName || '',
    email: bookkeeper.email || '',
    phoneNumber: bookkeeper.phoneNumber || '',
    zipCode: bookkeeper.zipCode || '',
    linkedInProfile: bookkeeper.linkedInProfile || '',
    professionalTitle: bookkeeper.professionalTitle || '',
    profileTagline: bookkeeper.profileTagline || '',
    yearsOfExperience: parseYearsExperience(bookkeeper),
    professionalBio:
      bookkeeper.professionalBio ||
      latestEvaluation?.professional_summary ||
      '',
    bookkeeperBackground: bookkeeper.bookkeeperBackground || '',
    skills: splitList(bookkeeper.skills),
    bookkeepingselect: splitList(bookkeeper.bookkeepingselect),
    quiceBooksOnline: bookkeeper.quiceBooksOnline || '',
    quickBooksDesktop: bookkeeper.quickBooksDesktop || '',
    xero: bookkeeper.xero || '',
    freshBooks: bookkeeper.freshBooks || '',
    waveAccounting: bookkeeper.waveAccounting || '',
    gusto: bookkeeper.gusto || '',
    excelSheets: bookkeeper.excelSheets || '',
    billMemo: bookkeeper.billMemo || '',
    industryExperience: splitList(bookkeeper.industryExperience),
    workHistory,
    assessmentProvider: bookkeeper.assessmentProvider || '',
    assessmentHighlights,
    downloadAssessment: bookkeeper.downloadAssessment || '',
    uploadAssessment: bookkeeper.uploadAssessment || '',
    uploadResume: bookkeeper.uploadResume || '',
    ownWordsQuote,
    ownWordsContext: bookkeeper.ownWordsContext || '',
    education: bookkeeper.education || '',
    availability: bookkeeper.availability || '',
    availabilityDays: splitList(bookkeeper.availabilityDays),
    hourlyRate: Number(bookkeeper.hourlyRate) || 0,
    hourRateRange: bookkeeper.hourRateRange || '',
    mountlyInterest: bookkeeper.mountlyInterest || '',
    referralName: bookkeeper.referralName || '',
  };
}
