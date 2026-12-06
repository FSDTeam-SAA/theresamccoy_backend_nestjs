import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { InjectModel } from '@nestjs/mongoose';

import { Model, Types } from 'mongoose';
import paginationHelper, { IOptions } from 'src/app/helpers/pagenation';

import {
  ApplicationForm,
  ApplicationFormDocument,
  FormStatus,
} from './entities/application-form.entity';

import {
  ApplicationSubmission,
  ApplicationSubmissionDocument,
  SubmissionStatus,
} from './entities/application-submission.entity';
import {
  Bookkeeper,
  BookkeeperDocument,
} from '../bookkeeper/entities/bookkeeper.entity';
import { AiService } from '../ai/ai.service';
import { buildAssessmentEvaluatePayload } from '../ai/ai-payload.mapper';

import { CreateSubmissionDto } from './dto/user/create-submission.dto';
import { ReviewApplicationDto } from './dto/admin/review-application.dto';

export interface SubmissionFilters {
  searchTerm?: string;
  status?: SubmissionStatus;
  formId?: string;
}

const escapeRegex = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

@Injectable()
export class ApplicationSubmissionService {
  constructor(
    @InjectModel(ApplicationSubmission.name)
    private readonly submissionModel: Model<ApplicationSubmissionDocument>,

    @InjectModel(ApplicationForm.name)
    private readonly formModel: Model<ApplicationFormDocument>,

    @InjectModel(Bookkeeper.name)
    private readonly bookkeeperModel: Model<BookkeeperDocument>,

    private readonly aiService: AiService,
  ) {}

  /**
   * Create / save application
   */
  async createOrUpdate(userId: string, dto: CreateSubmissionDto) {
    const form = await this.formModel.findOne({
      _id: dto.formId,
      // status: FormStatus.PUBLISHED,
      isActive: true,
    });

    if (!form) {
      throw new NotFoundException('Application form not found');
    }

    /**
     * Question IDs validate
     */
    const validQuestionIds = new Set(
      form.sections.flatMap((section) =>
        section.questions.map((question: any) => question._id.toString()),
      ),
    );

    for (const answer of dto.answers) {
      if (!validQuestionIds.has(answer.questionId)) {
        throw new BadRequestException(
          `Invalid question ID: ${answer.questionId}`,
        );
      }
    }

    /**
     * User already draft করেছে কি না
     */
    const existing = await this.submissionModel.findOne({
      userId,
      formId: dto.formId,
      status: SubmissionStatus.DRAFT,
    });

    if (existing) {
      existing.candidateName = dto.candidateName;
      existing.date = dto.date;
      existing.positionName = dto.positionName;
      existing.time = dto.time;
      existing.answers = dto.answers as any;

      return existing.save();
    }

    return this.submissionModel.create({
      userId: new Types.ObjectId(userId),

      formId: new Types.ObjectId(dto.formId),

      formVersion: form.version,

      candidateName: dto.candidateName,

      date: dto.date,

      positionName: dto.positionName,

      time: dto.time,

      answers: dto.answers,

      status: SubmissionStatus.DRAFT,
    });
  }

  async listPublishedFormsForUser(userId: string) {
    const [forms, submissions] = await Promise.all([
      this.formModel
        .find({ status: FormStatus.PUBLISHED, isActive: true })
        .select('title description version sections createdAt updatedAt')
        .sort({ createdAt: 1 })
        .lean(),
      this.submissionModel
        .find({ userId })
        .select('formId status score submittedAt updatedAt')
        .lean(),
    ]);

    const submissionByForm = new Map(
      submissions.map((sub) => [String(sub.formId), sub]),
    );

    return forms.map((form) => {
      const sub = submissionByForm.get(String(form._id));
      const questionsCount = (form.sections ?? []).reduce(
        (sum, sec) => sum + (sec.questions?.length ?? 0),
        0,
      );
      return {
        _id: form._id,
        title: form.title,
        description: form.description,
        version: form.version,
        sectionsCount: form.sections?.length ?? 0,
        questionsCount,
        mySubmission: sub
          ? {
              _id: sub._id,
              status: sub.status,
              score: sub.score,
              submittedAt: sub.submittedAt,
              updatedAt: (sub as { updatedAt?: Date }).updatedAt ?? null,
            }
          : null,
      };
    });
  }

  /**
   * User's application
   */
  async findMySubmission(userId: string, formId: string) {
    const submission = await this.submissionModel
      .findOne({
        userId,
        formId,
      })
      .lean();

    return submission;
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

    /**
     * এখানে তোমার calculation function call হবে
     */
    const calculationResult = await this.calculateSubmission(submission);

    submission.calculationResult = calculationResult;

    submission.status = SubmissionStatus.SUBMITTED;

    submission.submittedAt = new Date();

    return submission.save();
  }

  /**
   * Example calculation
   *
   * এখানে পরে তোমার real business calculation বসাবে।
   */
  private async calculateSubmission(submission: ApplicationSubmissionDocument) {
    const [form, bookkeeper] = await Promise.all([
      this.formModel.findById(submission.formId).lean(),
      this.bookkeeperModel.findOne({ userId: submission.userId }).lean(),
    ]);

    if (!form) {
      return {
        completedQuestions: submission.answers.length,
        calculatedAt: new Date(),
      };
    }

    const payload = buildAssessmentEvaluatePayload({
      userId: String(submission.userId),
      submission,
      form,
      bookkeeper,
    });

    if (payload.question_answer.length === 0) {
      return {
        completedQuestions: submission.answers.length,
        calculatedAt: new Date(),
      };
    }

    const aiResult = await this.aiService.evaluateAssessment(payload);
    submission.score = aiResult.scores?.overall_score ?? 0;

    if (bookkeeper) {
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

    return aiResult;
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
        .populate('userId')
        .populate('formId')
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
      .populate('userId')
      .populate('formId');

    if (!application) {
      throw new NotFoundException('Application not found');
    }

    return application;
  }

  async review(id: string, dto: ReviewApplicationDto) {
    if (!Types.ObjectId.isValid(id))
      throw new BadRequestException('Invalid submission ID');
    const submission = await this.submissionModel.findById(id);
    if (!submission) throw new NotFoundException('Application not found');
    if (submission.status === SubmissionStatus.DRAFT)
      throw new BadRequestException('Draft applications cannot be reviewed');
    submission.status = dto.status;
    if (dto.score !== undefined) submission.score = dto.score;
    if (dto.adminNote !== undefined) submission.adminNote = dto.adminNote;
    return submission.save();
  }
}
