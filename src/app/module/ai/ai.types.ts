export interface AiAssessmentApplicationData {
  professional_title: string;
  years_experience: number;
  industries_served: string[];
  professional_experience: string;
  software_skills: string[];
  certifications: string[];
  education: string;
  availability: string;
  employment_type: string;
}

export interface AiQuestionAnswerItem {
  question: string;
  options: string[];
  selected_option: string;
  /** Author's answer key (one of options); when set the AI never overrides it. */
  correct_option?: string;
}

/** POST /api/v1/match/rank — profile facts only, never names, contact or rates. */
export interface AiMatchRankRequest {
  business: {
    business_id: string;
    industry: string;
    services: string[];
    engagement_types: string[];
    current_system: string;
    work_arrangement: string;
    support_type: string;
    monthly_transaction_volume: string;
    where_they_stand: string[];
    notes: string;
  };
  candidates: {
    candidate_id: string;
    professional_title: string;
    years_experience: number;
    industries: string[];
    skills: string[];
    software: { name: string; level: string }[];
    certifications: string[];
    specialty_tracks: string[];
    work_arrangement: string;
    engagement_type: string;
    rule_score: number;
  }[];
}

export interface AiCandidateRanking {
  candidate_id: string;
  score: number;
  reasons: string[];
  skill_gaps: string[];
}

export interface AiMatchRankResponse {
  business_id: string;
  results: AiCandidateRanking[];
}

export interface AiRubricQuestion {
  question_id: string;
  question: string;
  context?: string;
  rubric: { criterion: string; max_points: number }[];
  answer: string;
}

export interface AiRubricScoreRequest {
  candidate_id: string;
  questions: AiRubricQuestion[];
}

export interface AiRubricQuestionResult {
  question_id: string;
  criteria: {
    criterion: string;
    awarded: number;
    max_points: number;
    rationale: string;
  }[];
  total_awarded: number;
  total_max: number;
  feedback: string;
}

export interface AiRubricScoreResponse {
  candidate_id: string;
  results: AiRubricQuestionResult[];
}

export interface AiEvaluateAssessmentRequest {
  candidate_id: string;
  candidate_name: string;
  application_data: AiAssessmentApplicationData;
  question_answer: AiQuestionAnswerItem[];
}

export interface AiQuestionResult {
  question: string;
  selected_option: string;
  correct_option: string;
  is_correct: boolean;
  skill_area: string;
}

export interface AiEvaluateAssessmentResponse {
  candidate_id: string;
  scores: {
    overall_score: number;
    correct_answers: number;
    total_questions: number;
    skill_areas: Record<string, number>;
  };
  question_results: AiQuestionResult[];
  skill_gaps: string[];
  core_competencies: string[];
  skills_assessment_highlights: string[];
  professional_summary: string;
  in_her_own_words: string;
}

export interface AiWorkHistoryItem {
  title: string;
  industry: string;
  employmentType: string;
  workMode: string;
  startYear: number;
  endYear?: number;
  isCurrent: boolean;
  description: string;
}

export interface AiBookkeeperProfilePayload {
  _id: string;
  firstName: string;
  lastName: string;
  email: string;
  phoneNumber: string;
  zipCode: string;
  linkedInProfile: string;
  professionalTitle: string;
  profileTagline: string;
  yearsOfExperience: number;
  professionalBio: string;
  bookkeeperBackground: string;
  skills: string[];
  bookkeepingselect: string[];
  quiceBooksOnline: string;
  quickBooksDesktop: string;
  xero: string;
  freshBooks: string;
  waveAccounting: string;
  gusto: string;
  excelSheets: string;
  billMemo: string;
  industryExperience: string[];
  workHistory: AiWorkHistoryItem[];
  assessmentProvider: string;
  assessmentHighlights: string[];
  downloadAssessment: string;
  uploadAssessment: string;
  uploadResume: string;
  ownWordsQuote: string;
  ownWordsContext: string;
  education: string;
  availability: string;
  availabilityDays: string[];
  hourlyRate: number;
  hourRateRange: string;
  mountlyInterest: string;
  referralName: string;
}

export interface AiCvExperienceItem {
  heading: string;
  period: string;
  description: string;
}

export interface AiCvDocument {
  profileId: string;
  name: string;
  headline: string;
  chips: string[];
  summary: string;
  coreCompetencies: string[];
  assessment: {
    highlights: string[];
    note: string;
  };
  industriesServed: string[];
  experience: AiCvExperienceItem[];
  ownWords: {
    quote: string;
    context: string;
  };
  education: string;
  footer: {
    disclaimer: string;
    cta: string;
  };
}

export const CV_REFINE_SCOPES = [
  'full',
  'headline',
  'chips',
  'summary',
  'coreCompetencies',
  'assessment',
  'industriesServed',
  'experience',
  'ownWords',
  'education',
] as const;

export type CvRefineScope = (typeof CV_REFINE_SCOPES)[number];

export interface AiRefineCvRequest {
  cv: AiCvDocument;
  scope: CvRefineScope;
  index?: number;
  instruction: string;
  profile: AiBookkeeperProfilePayload;
}
