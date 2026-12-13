import { ApplicationFormService } from './application-form.service';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';

import { InjectModel } from '@nestjs/mongoose';

import { Model, Types } from 'mongoose';
import paginationHelper, { IOptions } from 'src/app/helpers/pagenation';

import {
  ApplicationForm,
  ApplicationFormDocument,
  FormStatus,
  QuestionType,
} from './entities/application-form.entity';

import {
  ApplicationSubmission,
  ApplicationSubmissionDocument,
  IntegrityEventType,
  SubmissionStatus,
} from './entities/application-submission.entity';
import {
  Bookkeeper,
  BookkeeperDocument,
} from '../bookkeeper/entities/bookkeeper.entity';
import { AiService } from '../ai/ai.service';
import { DomainEvents } from '../../events/domain-events';
import { SettingsService } from '../settings/settings.service';
import { buildAssessmentEvaluatePayload } from '../ai/ai-payload.mapper';
import type {
  AiEvaluateAssessmentResponse,
  AiRubricQuestionResult,
} from '../ai/ai.types';
import {
  ChoiceOutcome,
  RubricOutcome,
  collectScorable,
  combineScores,
  gradeKeyed,
  percentileRank,
} from './assessment-scoring';

import { CreateSubmissionDto } from './dto/user/create-submission.dto';
import { ReviewApplicationDto } from './dto/admin/review-application.dto';

export interface SubmissionFilters {
  searchTerm?: string;
  status?: SubmissionStatus;
  formId?: string;
}

const escapeRegex = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Saves arriving this long after the deadline are still accepted (network lag). */
export const DEADLINE_GRACE_MS = 30_000;
/** Integrity events kept per attempt; later ones only count toward the flag. */
const MAX_STORED_INTEGRITY_EVENTS = 500;
const DAY_MS = 24 * 60 * 60 * 1000;

type FormLike = Pick<
  ApplicationForm,
  'sections' | 'title' | 'durationMinutes' | 'timed' | 'benchmarkScore'
> & { _id?: unknown; version: number };

@Injectable()
export class ApplicationSubmissionService {
  private readonly logger = new Logger(ApplicationSubmissionService.name);

  constructor(
    private readonly forms: ApplicationFormService,
    @InjectModel(ApplicationSubmission.name)
    private readonly submissionModel: Model<ApplicationSubmissionDocument>,

    @InjectModel(ApplicationForm.name)
    private readonly formModel: Model<ApplicationFormDocument>,

    @InjectModel(Bookkeeper.name)
    private readonly bookkeeperModel: Model<BookkeeperDocument>,

    private readonly aiService: AiService,

    private readonly events: DomainEvents,

    private readonly settings: SettingsService,
  ) {}

  /**
   * Starts (or resumes) an attempt. The server sets the start time, so a timed
   * assessment's clock can't be reset from the browser. Retakes are limited by
   * the assessmentMaxAttempts and assessmentRetakeCooldownDays settings.
   */
  async start(userId: string, formId: string) {
    const form = await this.forms.getPublishedForm(formId, userId);
    const draft = await this.submissionModel.findOne({
      userId,
      formId,
      status: SubmissionStatus.DRAFT,
    });
    if (draft) return this.withClock(draft);

    await this.assertCanStart(userId, formId);
    const previous = await this.submissionModel.countDocuments({
      userId,
      formId,
      status: { $ne: SubmissionStatus.DRAFT },
    });
    const now = new Date();
    // Upsert on the draft key so two quick clicks can't open two attempts.
    const created = await this.submissionModel.findOneAndUpdate(
      {
        userId: new Types.ObjectId(userId),
        formId: new Types.ObjectId(formId),
        status: SubmissionStatus.DRAFT,
      },
      {
        $setOnInsert: {
          formVersion: form.version,
          attempt: previous + 1,
          startedAt: now,
          deadlineAt: form.timed
            ? new Date(now.getTime() + form.durationMinutes * 60_000)
            : null,
          time: form.durationMinutes,
          answers: [],
        },
      },
      { new: true, upsert: true, setDefaultsOnInsert: true },
    );
    return this.withClock(created);
  }

  /** Remaining attempts and when the next one may start. */
  async attemptPolicy(userId: string, formId: string) {
    const [maxAttempts, cooldownDays, submitted] = await Promise.all([
      this.settings.get('assessmentMaxAttempts'),
      this.settings.get('assessmentRetakeCooldownDays'),
      this.submissionModel
        .find({ userId, formId, status: { $ne: SubmissionStatus.DRAFT } })
        .select('status submittedAt')
        .sort({ submittedAt: -1 })
        .lean(),
    ]);
    const passed = submitted.some(
      (s) => s.status === SubmissionStatus.APPROVED,
    );
    const last = submitted[0]?.submittedAt;
    const retakeAvailableAt =
      last && cooldownDays > 0
        ? new Date(new Date(last).getTime() + cooldownDays * DAY_MS)
        : null;
    return {
      attemptsUsed: submitted.length,
      maxAttempts,
      attemptsLeft: Math.max(maxAttempts - submitted.length, 0),
      passed,
      retakeAvailableAt:
        retakeAvailableAt && retakeAvailableAt > new Date()
          ? retakeAvailableAt
          : null,
    };
  }

  private async assertCanStart(userId: string, formId: string) {
    const policy = await this.attemptPolicy(userId, formId);
    if (policy.passed)
      throw new ConflictException(
        'You have already passed this assessment; no retake is needed',
      );
    if (policy.attemptsLeft <= 0)
      throw new ConflictException(
        `No attempts left: this assessment allows ${policy.maxAttempts}`,
      );
    if (policy.retakeAvailableAt)
      throw new ConflictException(
        `You can retake this assessment from ${policy.retakeAvailableAt.toISOString()}`,
      );
  }

  /** Adds the server time so the browser can correct its countdown for clock skew. */
  private withClock(submission: ApplicationSubmissionDocument | null) {
    if (!submission) throw new NotFoundException('Submission not found');
    return { ...submission.toObject(), serverNow: new Date() };
  }

  /**
   * Create / save application
   */
  async createOrUpdate(userId: string, dto: CreateSubmissionDto) {
    const form = await this.forms.getPublishedForm(dto.formId, userId);

    /**
     * Question IDs validate
     */
    const validQuestionIds = new Set(
      form.sections.flatMap((section) =>
        section.questions.map((question) =>
          String((question as unknown as { _id: unknown })._id),
        ),
      ),
    );

    if (
      new Set(dto.answers.map((answer) => answer.questionId)).size !==
      dto.answers.length
    )
      throw new BadRequestException('Each question must be answered once');
    for (const answer of dto.answers) {
      if (!validQuestionIds.has(answer.questionId)) {
        throw new BadRequestException(
          `Invalid question ID: ${answer.questionId}`,
        );
      }
    }

    let draft = await this.submissionModel.findOne({
      userId,
      formId: dto.formId,
      status: SubmissionStatus.DRAFT,
    });
    if (!draft) {
      await this.start(userId, dto.formId);
      draft = await this.submissionModel.findOne({
        userId,
        formId: dto.formId,
        status: SubmissionStatus.DRAFT,
      });
      if (!draft) throw new NotFoundException('Submission not found');
    }

    if (
      draft.deadlineAt &&
      Date.now() > draft.deadlineAt.getTime() + DEADLINE_GRACE_MS
    )
      throw new ConflictException(
        'Time is up for this assessment; your last saved answers will be submitted',
      );

    draft.formVersion = form.version;
    draft.candidateName = dto.candidateName;
    draft.date = dto.date;
    draft.positionName = dto.positionName;
    draft.time = form.durationMinutes;
    draft.answers = dto.answers as unknown as typeof draft.answers;
    return this.withClock(await draft.save());
  }

  async listPublishedFormsForUser(userId: string) {
    const [forms, submissions, maxAttempts] = await Promise.all([
      this.formModel
        .find({ status: FormStatus.PUBLISHED, isActive: true })
        .select(
          'title description version sections durationMinutes timed benchmarkScore createdAt updatedAt',
        )
        .sort({ createdAt: 1 })
        .lean(),
      this.submissionModel
        .find({ userId })
        .select('formId status score submittedAt updatedAt attempt deadlineAt')
        .sort({ updatedAt: -1, _id: -1 })
        .lean(),
      this.settings.get('assessmentMaxAttempts'),
    ]);

    return forms.map((form) => {
      const mine = submissions.filter(
        (sub) => String(sub.formId) === String(form._id),
      );
      // Sorted newest first, so [0] is the latest attempt.
      const sub = mine[0];
      const used = mine.filter((s) => s.status !== SubmissionStatus.DRAFT);
      const questionsCount = (form.sections ?? []).reduce(
        (sum, sec) => sum + (sec.questions?.length ?? 0),
        0,
      );
      return {
        _id: form._id,
        title: form.title,
        description: form.description,
        version: form.version,
        durationMinutes: form.durationMinutes,
        timed: !!form.timed,
        benchmarkScore: form.benchmarkScore ?? 70,
        sectionsCount: form.sections?.length ?? 0,
        questionsCount,
        attemptsUsed: used.length,
        maxAttempts,
        mySubmission: sub
          ? {
              _id: sub._id,
              status: sub.status,
              score: sub.score,
              attempt: sub.attempt ?? 1,
              deadlineAt: sub.deadlineAt ?? null,
              submittedAt: sub.submittedAt,
              updatedAt: (sub as { updatedAt?: Date }).updatedAt ?? null,
            }
          : null,
      };
    });
  }

  /**
   * The candidate's latest attempt, with benchmark and attempt policy. Grading
   * details that reveal answer keys are left out.
   */
  async findMySubmission(userId: string, formId: string) {
    const submission = await this.submissionModel
      .findOne({ userId, formId })
      .sort({ createdAt: -1, _id: -1 })
      .lean();
    const policy = await this.attemptPolicy(userId, formId);
    if (!submission) return null;

    const isDraft = submission.status === SubmissionStatus.DRAFT;
    const benchmark = isDraft ? null : await this.benchmark(submission);
    return {
      ...submission,
      calculationResult: isDraft
        ? null
        : toCandidateResult(submission.calculationResult),
      integrityEvents: undefined,
      benchmark,
      policy,
      serverNow: new Date(),
    };
  }

  /** Records browser integrity signals for the candidate's own running attempt. */
  async recordIntegrity(
    userId: string,
    submissionId: string,
    events: { type: IntegrityEventType; at?: Date | string }[],
  ) {
    if (!Types.ObjectId.isValid(submissionId))
      throw new BadRequestException('Invalid submission ID');
    const submission = await this.submissionModel.findOne({
      _id: submissionId,
      userId,
      status: SubmissionStatus.DRAFT,
    });
    if (!submission)
      throw new NotFoundException('No running attempt to record against');

    const now = Date.now();
    const floor = submission.startedAt?.getTime() ?? now;
    const accepted = events.map((event) => {
      const at = event.at ? new Date(event.at).getTime() : NaN;
      // Never trust a client time outside the attempt window.
      const clamped = Number.isFinite(at) && at >= floor && at <= now + 60_000;
      return { type: event.type, at: new Date(clamped ? at : now) };
    });
    const room =
      MAX_STORED_INTEGRITY_EVENTS - submission.integrityEvents.length;
    const threshold = await this.settings.get(
      'assessmentIntegrityFlagThreshold',
    );
    const total = submission.integrityEvents.length + accepted.length;
    await this.submissionModel.updateOne(
      { _id: submission._id },
      {
        ...(room > 0
          ? {
              $push: {
                integrityEvents: { $each: accepted.slice(0, room) },
              },
            }
          : {}),
        $set: { integrityFlagged: total >= threshold },
      },
    );
    return { recorded: accepted.length, flagged: total >= threshold };
  }

  /**
   * Submit final application
   */
  async submit(userId: string, submissionId: string) {
    const submission = await this.submissionModel.findOne({
      _id: submissionId,
      userId,
    });

    if (!submission) {
      throw new NotFoundException('Application submission not found');
    }

    if (submission.status !== SubmissionStatus.DRAFT) {
      throw new BadRequestException('Application already submitted');
    }

    const form = await this.forms.getPublishedForm(
      String(submission.formId),
      userId,
    );
    if (form.version !== submission.formVersion)
      throw new BadRequestException(
        'Form changed; reload and save the current form before submitting',
      );
    // After the time limit, missing answers simply score zero.
    // The grace period only forgives late saves; once the deadline itself has
    // passed, a submit must not be rejected for missing answers.
    const timeUp =
      !!submission.deadlineAt && Date.now() >= submission.deadlineAt.getTime();
    if (!timeUp) assertRequiredAnswers(form, submission);
    const saved = await this.finalize(submission, form, {
      autoSubmitted: false,
    });
    // The candidate gets the same view as GET /my: scores and feedback, but
    // not per-question correct options or integrity events.
    return {
      ...saved.toObject(),
      calculationResult: toCandidateResult(saved.calculationResult),
      integrityEvents: undefined,
    };
  }

  /**
   * Submits timed attempts whose deadline has passed. Called by the scheduler;
   * returns how many were submitted.
   */
  async autoSubmitExpired(limit = 50) {
    const expired = await this.submissionModel
      .find({
        status: SubmissionStatus.DRAFT,
        deadlineAt: {
          $ne: null,
          $lt: new Date(Date.now() - DEADLINE_GRACE_MS),
        },
      })
      .limit(limit);
    let done = 0;
    for (const submission of expired) {
      try {
        const form = await this.formModel.findById(submission.formId).lean();
        if (!form) continue;
        await this.finalize(submission, form, { autoSubmitted: true });
        done++;
      } catch (error) {
        this.logger.error(
          `Auto-submit of ${String(submission._id)} failed: ${String(error)}`,
        );
      }
    }
    return done;
  }

  private async finalize(
    submission: ApplicationSubmissionDocument,
    form: FormLike,
    { autoSubmitted }: { autoSubmitted: boolean },
  ) {
    const calculationResult = await this.calculateSubmission(submission, form);
    submission.calculationResult = calculationResult;
    submission.status = SubmissionStatus.SUBMITTED;
    submission.submittedAt = new Date();
    submission.autoSubmitted = autoSubmitted;

    const saved = await submission.save();
    this.events.emit('assessment.scored', {
      submissionId: String(saved._id),
      userId: String(saved.userId),
      formTitle: form.title,
      score: saved.score ?? undefined,
    });
    return saved;
  }

  /**
   * Scores keyed choice questions in code, unkeyed ones and rubric answers with
   * the AI service. If the AI is unavailable the attempt is still submitted,
   * with scoringStatus "pending" so an admin can re-run the evaluation.
   */
  private async calculateSubmission(
    submission: ApplicationSubmissionDocument,
    formArg?: FormLike | null,
  ) {
    const [form, bookkeeper] = await Promise.all([
      formArg ?? this.formModel.findById(submission.formId).lean(),
      this.bookkeeperModel.findOne({ userId: submission.userId }).lean(),
    ]);
    if (!form) {
      return {
        completedQuestions: submission.answers.length,
        calculatedAt: new Date(),
      };
    }

    const { choice, rubric } = collectScorable(form, submission.answers);
    const choiceOutcomes: ChoiceOutcome[] = gradeKeyed(choice);
    const rubricOutcomes: RubricOutcome[] = [];
    let aiResult: AiEvaluateAssessmentResponse | null = null;
    let rubricResults: AiRubricQuestionResult[] = [];
    const errors: string[] = [];

    const answered = choice.filter((item) => item.selected !== null);
    if (answered.length) {
      const payload = buildAssessmentEvaluatePayload({
        userId: String(submission.userId),
        submission,
        form: form as ApplicationForm,
        bookkeeper,
      });
      payload.question_answer = answered.map((item) => ({
        question: item.question,
        options: item.options,
        selected_option: item.selected!,
        ...(item.correct ? { correct_option: item.correct } : {}),
      }));
      try {
        aiResult = await this.aiService.evaluateAssessment(payload);
        // Results come back in request order; code-keyed ones are already graded.
        answered.forEach((item, index) => {
          const result = aiResult?.question_results?.[index];
          if (item.correct === null && result)
            choiceOutcomes.push({
              id: item.id,
              isCorrect: !!result.is_correct,
              points: item.points,
            });
        });
      } catch (error) {
        errors.push('choice');
        this.logger.warn(`AI choice scoring failed: ${String(error)}`);
      }
    }

    const written = rubric.filter((item) => item.answer.trim());
    if (written.length) {
      try {
        const marked = await this.aiService.scoreRubric({
          candidate_id: String(submission.userId),
          questions: written.map((item) => ({
            question_id: item.id,
            question: item.question,
            context: item.context || undefined,
            rubric: item.rubric.map((c) => ({
              criterion: c.criterion,
              max_points: c.maxPoints,
            })),
            answer: item.answer.slice(0, 20_000),
          })),
        });
        rubricResults = marked.results ?? [];
        for (const result of rubricResults)
          rubricOutcomes.push({
            id: result.question_id,
            awarded: result.total_awarded,
            max: result.total_max,
          });
      } catch (error) {
        errors.push('rubric');
        this.logger.warn(`AI rubric scoring failed: ${String(error)}`);
      }
    }

    const summary = combineScores(
      choice,
      choiceOutcomes,
      rubric,
      rubricOutcomes,
    );
    submission.score = summary.overallScore;
    submission.scoringStatus = summary.pending > 0 ? 'pending' : 'scored';

    if (bookkeeper && aiResult) {
      const bookkeeperUpdate: Record<string, unknown> = {
        assessmentProvider: 'Bookkeepers Marketplace AI',
      };
      if (aiResult.skills_assessment_highlights?.length) {
        bookkeeperUpdate.assessmentHighlights =
          aiResult.skills_assessment_highlights;
      }
      if (!bookkeeper.ownWordsQuote && aiResult.in_her_own_words) {
        bookkeeperUpdate.ownWordsQuote = aiResult.in_her_own_words;
      }
      await this.bookkeeperModel.updateOne(
        { _id: bookkeeper._id },
        { $set: bookkeeperUpdate },
      );
    }

    return {
      ...(aiResult ?? {}),
      scores: {
        ...(aiResult?.scores ?? { skill_areas: {} }),
        overall_score: summary.overallScore,
        correct_answers: summary.correctAnswers,
        total_questions: summary.totalChoiceQuestions,
      },
      summary,
      rubric_results: rubricResults,
      ai_errors: errors,
      calculatedAt: new Date(),
    };
  }

  async evaluateWithAi(id: string) {
    if (!Types.ObjectId.isValid(id)) {
      throw new BadRequestException('Invalid submission ID');
    }
    const submission = await this.submissionModel.findById(id);
    if (!submission) {
      throw new NotFoundException('Application not found');
    }
    if (submission.status === SubmissionStatus.DRAFT) {
      throw new BadRequestException('Draft applications cannot be evaluated');
    }
    submission.calculationResult = await this.calculateSubmission(submission);
    return submission.save();
  }

  /** Percentile among other scored attempts at the same form, plus the form's industry benchmark. */
  private async benchmark(
    submission: Pick<ApplicationSubmission, 'formId' | 'score'> & {
      _id: Types.ObjectId;
    },
  ) {
    const [form, peers] = await Promise.all([
      this.formModel
        .findById(submission.formId)
        .select('benchmarkScore')
        .lean(),
      this.submissionModel
        .find({
          formId: submission.formId,
          _id: { $ne: submission._id },
          status: { $ne: SubmissionStatus.DRAFT },
          scoringStatus: { $ne: 'pending' },
        })
        .select('score')
        .limit(5000)
        .lean(),
    ]);
    const benchmarkScore = form?.benchmarkScore ?? 70;
    const score = submission.score ?? 0;
    return {
      percentile: percentileRank(
        score,
        peers.map((p) => p.score ?? 0),
      ),
      peers: peers.length,
      benchmarkScore,
      meetsBenchmark: score >= benchmarkScore,
    };
  }

  /**
   * ADMIN
   * Get all submitted applications
   */
  async findAll(filters: SubmissionFilters = {}, options: IOptions = {}) {
    const pagination = paginationHelper(options);
    const page = Math.max(pagination.page, 1);
    const limit = Math.min(Math.max(pagination.limit, 1), 100);
    const skip = (page - 1) * limit;
    const allowedSortFields = [
      'createdAt',
      'updatedAt',
      'candidateName',
      'status',
    ];
    const sortBy = allowedSortFields.includes(pagination.sortBy)
      ? pagination.sortBy
      : 'createdAt';
    const where: Record<string, unknown> = {};

    if (filters.searchTerm?.trim()) {
      const search = new RegExp(escapeRegex(filters.searchTerm.trim()), 'i');
      where.$or = [{ candidateName: search }, { positionName: search }];
    }

    if (filters.status) {
      if (!Object.values(SubmissionStatus).includes(filters.status)) {
        throw new BadRequestException('Invalid submission status');
      }
      where.status = filters.status;
    }

    if (filters.formId) {
      if (!Types.ObjectId.isValid(filters.formId)) {
        throw new BadRequestException('Invalid form ID');
      }
      where.formId = new Types.ObjectId(filters.formId);
    }

    const [total, data] = await Promise.all([
      this.submissionModel.countDocuments(where),
      this.submissionModel
        .find(where)
        .populate('userId', 'firstName lastName email')
        .populate(
          'formId',
          'title version durationMinutes timed benchmarkScore',
        )
        .skip(skip)
        .limit(limit)
        .sort({ [sortBy]: pagination.sortOrder }),
    ]);

    return {
      meta: { page, limit, total },
      data,
    };
  }

  /**
   * ADMIN
   */
  async findOne(id: string) {
    if (!Types.ObjectId.isValid(id)) {
      throw new BadRequestException('Invalid submission ID');
    }

    const application = await this.submissionModel
      .findById(id)
      .populate('userId', 'firstName lastName email')
      .populate('formId');

    if (!application) {
      throw new NotFoundException('Application not found');
    }

    const benchmark =
      application.status === SubmissionStatus.DRAFT
        ? null
        : await this.benchmark({
            _id: application._id,
            formId:
              (application.formId as unknown as { _id?: Types.ObjectId })._id ??
              application.formId,
            score: application.score,
          });
    return { ...application.toObject(), benchmark };
  }

  async review(id: string, dto: ReviewApplicationDto) {
    if (!Types.ObjectId.isValid(id))
      throw new BadRequestException('Invalid submission ID');
    const submission = await this.submissionModel.findById(id);
    if (!submission) throw new NotFoundException('Application not found');
    if (submission.status === SubmissionStatus.DRAFT)
      throw new BadRequestException('Draft applications cannot be reviewed');
    submission.status = dto.status;
    if (dto.score !== undefined) {
      submission.score = dto.score;
      // An admin's score settles a pending AI evaluation.
      submission.scoringStatus = 'scored';
    }
    if (dto.adminNote !== undefined) submission.adminNote = dto.adminNote;
    return submission.save();
  }
}

/** Required answers, except that the time limit already settled missing ones. */
function assertRequiredAnswers(
  form: Pick<ApplicationForm, 'sections'>,
  submission: Pick<ApplicationSubmission, 'answers'>,
) {
  const present = (value: unknown): boolean =>
    value !== null &&
    value !== undefined &&
    (typeof value !== 'string' || value.trim().length > 0) &&
    (!Array.isArray(value) || value.length > 0);
  for (const section of form.sections)
    for (const question of section.questions) {
      const answer = submission.answers.find(
        (item) =>
          String(item.questionId) ===
          String((question as unknown as { _id: unknown })._id),
      );
      const hasAnswer =
        question.type === QuestionType.SUB_QUESTION
          ? !!answer?.subAnswers?.length
          : question.type === QuestionType.TABLE
            ? !!answer?.tableAnswers?.some((row) =>
                row.cells.some((cell) => present(cell.value)),
              )
            : present(answer?.value);
      if (question.required && !hasAnswer)
        throw new BadRequestException(
          'Required answer missing: ' + question.title,
        );
      if (answer?.subAnswers?.length)
        for (const sub of question.subQuestions) {
          if (
            sub.required &&
            !present(
              answer.subAnswers.find(
                (item) =>
                  String(item.subQuestionId) ===
                  String((sub as unknown as { _id: unknown })._id),
              )?.value,
            )
          )
            throw new BadRequestException(
              'Required sub-answer missing: ' + sub.question,
            );
        }
    }
}

/**
 * What a candidate may see of their grading: scores, skill gaps and rubric
 * feedback, but not per-question correct options (that would be an answer key
 * for the next attempt).
 */
export function toCandidateResult(result: unknown) {
  if (!result || typeof result !== 'object') return null;
  const r = result as Record<string, unknown>;
  return {
    scores: r.scores ?? null,
    summary: r.summary ?? null,
    skill_gaps: r.skill_gaps ?? [],
    core_competencies: r.core_competencies ?? [],
    rubric_results: r.rubric_results ?? [],
  };
}
