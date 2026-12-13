/**
 * Assessment scoring and form rules (proposal: "Assessment Engine — multiple
 * question types, automated scoring with AI assistance, benchmarking").
 *
 * Pure functions only, so the rules are unit-tested without a database:
 * - choice questions with an author answer key are graded here, in code;
 * - choice questions without a key are graded by the AI service;
 * - case-study / practical answers are marked by the AI against the rubric;
 * - unanswered questions count as zero (they used to be left out entirely,
 *   which raised the score of anyone who skipped questions).
 */
import { BadRequestException } from '@nestjs/common';
import {
  QuestionType,
  RUBRIC_TYPES,
  type ApplicationForm,
  type QuestionOption,
} from './entities/application-form.entity';
import type { QuestionAnswer } from './entities/application-submission.entity';

type WithId = { _id?: unknown };
type OptionLike = Pick<QuestionOption, 'label' | 'value'>;

const idOf = (item: WithId) =>
  item._id === undefined || item._id === null
    ? ''
    : (item._id as { toString(): string }).toString();
const labelOf = (option: OptionLike) => option.label || option.value;

/** Choice question (or sub-question) as scored by code or by the AI. */
export interface ChoiceItem {
  id: string;
  question: string;
  options: string[];
  /** Label the candidate picked, or null when unanswered. */
  selected: string | null;
  /** Label of the author's correct option, or null when no key is set. */
  correct: string | null;
  points: number;
}

export interface RubricItem {
  id: string;
  question: string;
  context: string;
  rubric: { criterion: string; maxPoints: number }[];
  answer: string;
  maxPoints: number;
}

/** Resolve a stored answer (option value or label) to the option's label. */
function selectedLabel(options: OptionLike[], value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const raw = Array.isArray(value) ? value[0] : value;
  if (raw === null || raw === undefined) return null;
  const text = String(raw as string | number);
  const match = options.find((o) => o.value === text || o.label === text);
  return match ? labelOf(match) : null;
}

function correctLabel(options: OptionLike[], key?: string | null) {
  if (!key) return null;
  const match = options.find((o) => o.value === key || o.label === key);
  return match ? labelOf(match) : null;
}

const SINGLE_CHOICE: readonly QuestionType[] = [
  QuestionType.SELECT,
  QuestionType.RADIO,
];

/** Everything in a form that contributes to the score, paired with the answers. */
export function collectScorable(
  form: Pick<ApplicationForm, 'sections'>,
  answers: Pick<QuestionAnswer, 'questionId' | 'value' | 'subAnswers'>[],
): { choice: ChoiceItem[]; rubric: RubricItem[] } {
  const byQuestion = new Map(answers.map((a) => [String(a.questionId), a]));
  const choice: ChoiceItem[] = [];
  const rubric: RubricItem[] = [];

  for (const section of form.sections ?? []) {
    for (const question of section.questions ?? []) {
      const id = idOf(question as WithId);
      const answer = byQuestion.get(id);

      if (RUBRIC_TYPES.includes(question.type)) {
        const criteria = (question.rubric ?? []).map((c) => ({
          criterion: c.criterion,
          maxPoints: c.maxPoints,
        }));
        if (!criteria.length) continue;
        rubric.push({
          id,
          question: question.title,
          context: question.description ?? '',
          rubric: criteria,
          answer: typeof answer?.value === 'string' ? answer.value : '',
          maxPoints: criteria.reduce((sum, c) => sum + c.maxPoints, 0),
        });
        continue;
      }

      if (SINGLE_CHOICE.includes(question.type) && question.options?.length) {
        choice.push({
          id,
          question: question.title,
          options: question.options.map(labelOf),
          selected: selectedLabel(question.options, answer?.value),
          correct: correctLabel(question.options, question.correctOption),
          points: question.points ?? 1,
        });
      }

      if (question.type === QuestionType.SUB_QUESTION) {
        const subAnswers = new Map(
          (answer?.subAnswers ?? []).map((s) => [String(s.subQuestionId), s]),
        );
        for (const sub of question.subQuestions ?? []) {
          if (!SINGLE_CHOICE.includes(sub.type) || !sub.options?.length)
            continue;
          const subId = idOf(sub as WithId);
          choice.push({
            id: `${id}:${subId}`,
            question: sub.question,
            options: sub.options.map(labelOf),
            selected: selectedLabel(sub.options, subAnswers.get(subId)?.value),
            correct: correctLabel(sub.options, sub.correctOption),
            points: 1,
          });
        }
      }
    }
  }
  return { choice, rubric };
}

export interface ChoiceOutcome {
  id: string;
  isCorrect: boolean;
  points: number;
}

export interface RubricOutcome {
  id: string;
  awarded: number;
  max: number;
}

/**
 * Overall percentage across choice and rubric questions, weighted by points.
 * Unanswered questions score zero; questions the AI could not mark are left
 * out and reported through `pending`.
 */
export function combineScores(
  choice: ChoiceItem[],
  choiceOutcomes: ChoiceOutcome[],
  rubric: RubricItem[],
  rubricOutcomes: RubricOutcome[],
) {
  const choiceById = new Map(choiceOutcomes.map((o) => [o.id, o]));
  const rubricById = new Map(rubricOutcomes.map((o) => [o.id, o]));
  let earned = 0;
  let possible = 0;
  let pending = 0;
  let correctAnswers = 0;

  for (const item of choice) {
    const outcome = item.selected === null ? null : choiceById.get(item.id);
    if (item.selected !== null && !outcome) {
      pending++;
      continue;
    }
    possible += item.points;
    if (outcome?.isCorrect) {
      earned += item.points;
      correctAnswers++;
    }
  }
  for (const item of rubric) {
    const outcome = item.answer.trim() ? rubricById.get(item.id) : null;
    if (item.answer.trim() && !outcome) {
      pending++;
      continue;
    }
    possible += item.maxPoints;
    earned += Math.min(Math.max(outcome?.awarded ?? 0, 0), item.maxPoints);
  }

  return {
    overallScore: possible ? round2((earned / possible) * 100) : 0,
    earnedPoints: round2(earned),
    possiblePoints: round2(possible),
    correctAnswers,
    totalChoiceQuestions: choice.length,
    pending,
  };
}

/** Code grading for keyed choice questions the candidate answered. */
export function gradeKeyed(choice: ChoiceItem[]): ChoiceOutcome[] {
  return choice
    .filter((item) => item.selected !== null && item.correct !== null)
    .map((item) => ({
      id: item.id,
      isCorrect: item.selected === item.correct,
      points: item.points,
    }));
}

/**
 * Share of peer scores this score beats (ties count half), 0–100. Null when
 * there are no peers to compare with.
 */
export function percentileRank(score: number, peers: number[]): number | null {
  if (!peers.length) return null;
  const below = peers.filter((p) => p < score).length;
  const equal = peers.filter((p) => p === score).length;
  return Math.round(((below + equal / 2) / peers.length) * 100);
}

const round2 = (value: number) => Math.round(value * 100) / 100;

/**
 * Admin-side form rules: answer keys must name an offered option, and rubric
 * questions need at least one criterion.
 */
export function validateAssessmentForm(form: {
  sections?: {
    questions?: {
      title: string;
      type: QuestionType;
      options?: OptionLike[];
      correctOption?: string | null;
      rubric?: { criterion: string; maxPoints: number }[];
      subQuestions?: {
        question: string;
        options?: OptionLike[];
        correctOption?: string | null;
      }[];
    }[];
  }[];
}) {
  for (const section of form.sections ?? [])
    for (const question of section.questions ?? []) {
      if (
        question.correctOption &&
        !correctLabel(question.options ?? [], question.correctOption)
      )
        throw new BadRequestException(
          `"${question.title}": the answer key must be one of its options`,
        );
      if (RUBRIC_TYPES.includes(question.type) && !question.rubric?.length)
        throw new BadRequestException(
          `"${question.title}": case-study and practical questions need at least one rubric criterion`,
        );
      for (const sub of question.subQuestions ?? [])
        if (
          sub.correctOption &&
          !correctLabel(sub.options ?? [], sub.correctOption)
        )
          throw new BadRequestException(
            `"${sub.question}": the answer key must be one of its options`,
          );
    }
}

/** The form as candidates may see it: answer keys removed. */
export function toCandidateForm<T extends { sections?: unknown[] }>(
  form: T,
): T {
  const strip = <Q extends Record<string, unknown>>(question: Q) => {
    const { correctOption: _key, ...rest } = question;
    void _key;
    return rest;
  };
  return {
    ...form,
    sections: (form.sections ?? []).map((section) => {
      const s = section as { questions?: Record<string, unknown>[] };
      return {
        ...s,
        questions: (s.questions ?? []).map((question) => ({
          ...strip(question),
          subQuestions: (
            (question.subQuestions as Record<string, unknown>[] | undefined) ??
            []
          ).map(strip),
        })),
      };
    }),
  };
}
