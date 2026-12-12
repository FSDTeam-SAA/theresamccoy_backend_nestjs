import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';

import buildWhereConditions, {
  escapeSearch,
} from 'src/app/helpers/buildWhereConditions';
import paginationHelper, { IOptions } from 'src/app/helpers/pagenation';
import { IFilterParams } from 'src/app/helpers/pick';

import { User, UserDocument } from '../user/entities/user.entity';
import {
  ApplicationSubmission,
  ApplicationSubmissionDocument,
} from '../application/entities/application-submission.entity';
import { AiService } from '../ai/ai.service';
import { DomainEvents } from '../../events/domain-events';
import { buildBookkeeperAiProfilePayload } from '../ai/ai-payload.mapper';
import { AiCvDocument } from '../ai/ai.types';
import { RefineCvDto } from './dto/bookkeeper-cv.dto';

import {
  CreateBookkeeperAssessmentDto,
  CreateBookkeeperAvailabilityDto,
  CreateBookkeeperDto,
  CreateBookkeeperSkillsDto,
  CreateExperienceDto,
} from './dto/create-bookkeeper.dto';

import { UpdateMyBookkeeperProfileDto } from './dto/bookkeeper-profile.dto';
import { UpdateBookkeeperDto } from './dto/update-bookkeeper.dto';

import { fileUpload } from 'src/app/helpers/fileUploder';
import {
  Bookkeeper,
  BookkeeperDocument,
  BookkeeperStatus,
} from './entities/bookkeeper.entity';

/** Fields the public marketplace may sort by (never contact fields). */
const PUBLIC_SORT_FIELDS = new Set([
  'createdAt',
  'hourlyRate',
  'yearsOfExperience',
  'projectsCompleted',
  'firstName',
]);

/** Marketplace `software` filter value → Bookkeeper proficiency fields (DTO spellings kept). */
const SOFTWARE_FIELDS: Record<string, string[]> = {
  quickbooks: ['quiceBooksOnline', 'quickBooksDesktop'],
  xero: ['xero'],
  freshbooks: ['freshBooks'],
  wave: ['waveAccounting'],
  excel: ['excelSheets'],
  bill: ['billMemo'],
  gusto: ['gusto'],
};

@Injectable()
export class BookkeeperService {
  constructor(
    @InjectModel(Bookkeeper.name)
    private readonly bookkeeperModel: Model<BookkeeperDocument>,

    @InjectModel(User.name)
    private readonly userModel: Model<UserDocument>,

    @InjectModel(ApplicationSubmission.name)
    private readonly submissionModel: Model<ApplicationSubmissionDocument>,

    private readonly aiService: AiService,

    private readonly events: DomainEvents,
  ) {}

  async assertOwner(id: string, actor: { id: string; role: string }) {
    const profile = await this.bookkeeperModel.findById(id);
    if (!profile) throw new HttpException('Bookkeeper not found', 404);
    if (actor.role !== 'admin' && String(profile.userId) !== actor.id)
      throw new HttpException('Forbidden', 403);
  }

  // Step 1 - Personal Information

  async createBookkeeper(
    userId: string,
    createBookkeeperDto: CreateBookkeeperDto,
  ) {
    const user = await this.userModel.findById(userId);

    if (!user) {
      throw new HttpException('User not found', HttpStatus.NOT_FOUND);
    }

    const existingBookkeeper = await this.bookkeeperModel.findOne({
      userId: user._id,
    });

    if (existingBookkeeper) {
      throw new HttpException(
        'Bookkeeper profile already exists',
        HttpStatus.CONFLICT,
      );
    }

    return this.bookkeeperModel.create({
      ...createBookkeeperDto,
      userId: user._id,
    });
  }

  // Step 2 - Experience

  async createExperience(
    bookkeeperId: string,
    createExperienceDto: CreateExperienceDto,
  ) {
    const bookkeeper = await this.bookkeeperModel.findByIdAndUpdate(
      bookkeeperId,
      {
        $set: createExperienceDto,
      },
      {
        new: true,
        runValidators: true,
      },
    );

    if (!bookkeeper) {
      throw new HttpException('Bookkeeper not found', HttpStatus.NOT_FOUND);
    }

    return bookkeeper;
  }

  // Step 3 - Skills

  async createSkills(
    bookkeeperId: string,
    createSkillsDto: CreateBookkeeperSkillsDto,
  ) {
    const bookkeeper = await this.bookkeeperModel.findByIdAndUpdate(
      bookkeeperId,
      {
        $set: createSkillsDto,
      },
      {
        new: true,
        runValidators: true,
      },
    );

    if (!bookkeeper) {
      throw new HttpException('Bookkeeper not found', HttpStatus.NOT_FOUND);
    }

    return bookkeeper;
  }

  // Step 4 - Assessment

  async createAssessment(
    bookkeeperId: string,
    createAssessmentDto: CreateBookkeeperAssessmentDto,
    files?: {
      uploadResume?: Express.Multer.File[];
      uploadAssessment?: Express.Multer.File[];
    },
  ) {
    const assessmentData = { ...createAssessmentDto };
    const resumeFile = files?.uploadResume?.[0];
    const assessmentFile = files?.uploadAssessment?.[0];

    if (resumeFile) {
      const resume = await fileUpload.uploadToS3(resumeFile);
      assessmentData.uploadResume = resume.url;
    }
    if (assessmentFile) {
      const assessment = await fileUpload.uploadToS3(assessmentFile);
      assessmentData.uploadAssessment = assessment.url;
    }
    const bookkeeper = await this.bookkeeperModel.findByIdAndUpdate(
      bookkeeperId,
      {
        $set: assessmentData,
      },
      {
        new: true,
        runValidators: true,
      },
    );

    if (!bookkeeper) {
      throw new HttpException('Bookkeeper not found', HttpStatus.NOT_FOUND);
    }

    return bookkeeper;
  }

  // Step 5 - Availability

  async createAvailability(
    bookkeeperId: string,
    createAvailabilityDto: CreateBookkeeperAvailabilityDto,
  ) {
    const bookkeeper = await this.bookkeeperModel.findByIdAndUpdate(
      bookkeeperId,
      {
        $set: createAvailabilityDto,
      },
      {
        new: true,
        runValidators: true,
      },
    );

    if (!bookkeeper) {
      throw new HttpException('Bookkeeper not found', HttpStatus.NOT_FOUND);
    }

    return bookkeeper;
  }

  // Get All

  async getAllBookkeepers(
    params: IFilterParams,
    options: IOptions,
    requesterRoleOrAdmin?: string | boolean,
  ) {
    const isAdmin =
      requesterRoleOrAdmin === 'admin' || requesterRoleOrAdmin === true;
    const paging = paginationHelper(options);
    const { limit, page, skip, sortOrder } = paging;
    // Public callers may only sort by non-private fields: ordering by `email`
    // or `phoneNumber` would let anyone infer redacted values.
    const sortBy =
      isAdmin || PUBLIC_SORT_FIELDS.has(paging.sortBy)
        ? paging.sortBy
        : 'createdAt';

    const {
      industry,
      skill,
      software,
      certification,
      minExperience,
      ...plainFilters
    } = params;
    const extraConditions: Record<string, unknown> = {
      ...this.marketplaceFilterConditions(
        industry,
        skill,
        software,
        certification,
        minExperience,
      ),
    };
    if (!isAdmin) {
      extraConditions.status = BookkeeperStatus.APPROVED;
    }

    const whereCondition = buildWhereConditions(
      plainFilters,
      [
        'firstName',
        'lastName',
        'city',
        'state',
        // Contact fields are redacted for non-admins; searching them would leak them.
        ...(isAdmin ? ['email', 'phoneNumber', 'status'] : []),
      ],
      extraConditions,
    );

    const bookkeepers = await this.bookkeeperModel
      .find(whereCondition)
      .sort({
        [sortBy]: sortOrder,
      })
      .skip(skip)
      .limit(limit);

    const total = await this.bookkeeperModel.countDocuments(whereCondition);

    return {
      data: bookkeepers,
      meta: {
        total,
        page,
        limit,
      },
    };
  }

  /**
   * Marketplace filters that span several schema fields (industry, skill, software).
   * Values are escaped before use in a regex; non-string inputs are ignored.
   */
  private marketplaceFilterConditions(
    industry: unknown,
    skill: unknown,
    software: unknown,
    certification?: unknown,
    minExperience?: unknown,
  ): Record<string, unknown> {
    const contains = (value: string) => ({
      $regex: escapeSearch(value.trim()),
      $options: 'i',
    });
    const and: Record<string, unknown>[] = [];

    if (typeof industry === 'string' && industry.trim()) {
      and.push({ industryExperience: contains(industry) });
    }
    if (typeof skill === 'string' && skill.trim()) {
      and.push({
        $or: ['skills', 'specializations', 'bookkeepingselect'].map(
          (field) => ({ [field]: contains(skill) }),
        ),
      });
    }
    if (typeof certification === 'string' && certification.trim()) {
      and.push({ 'certifications.title': contains(certification) });
    }
    const years = Number(minExperience);
    if (
      minExperience !== undefined &&
      minExperience !== '' &&
      Number.isFinite(years)
    ) {
      and.push({ yearsOfExperience: { $gte: Math.max(0, years) } });
    }
    if (typeof software === 'string' && software.trim()) {
      const fields = SOFTWARE_FIELDS[software.trim().toLowerCase()];
      if (!fields) {
        throw new HttpException(
          `Unknown software filter. Use one of: ${Object.keys(SOFTWARE_FIELDS).join(', ')}`,
          HttpStatus.BAD_REQUEST,
        );
      }
      // Same rule as matching: a proficiency value other than none/no/n-a counts.
      and.push({
        $or: fields.map((field) => ({
          [field]: {
            $exists: true,
            $nin: [null, '', 'None', 'none', 'No', 'no', 'N/A', 'n/a'],
          },
        })),
      });
    }

    return and.length ? { $and: and } : {};
  }

  // Get Single - সব data একসাথে

  async getSingleBookkeeper(id: string) {
    const bookkeeper = await this.bookkeeperModel.findOne({
      _id: id,
      status: BookkeeperStatus.APPROVED,
    });

    if (!bookkeeper) {
      throw new HttpException('Bookkeeper not found', HttpStatus.NOT_FOUND);
    }

    return bookkeeper;
  }

  async reviewBookkeeper(
    id: string,
    adminId: string,
    status: BookkeeperStatus,
    rejectionReason?: string,
  ) {
    if (status === BookkeeperStatus.REJECTED && !rejectionReason?.trim()) {
      throw new HttpException(
        'Rejection reason is required',
        HttpStatus.BAD_REQUEST,
      );
    }
    const result = await this.bookkeeperModel.findByIdAndUpdate(
      id,
      {
        $set: {
          status,
          reviewedBy: adminId,
          reviewedAt: new Date(),
          rejectionReason:
            status === BookkeeperStatus.REJECTED
              ? rejectionReason?.trim()
              : null,
        },
      },
      { new: true, runValidators: true },
    );
    if (!result)
      throw new HttpException('Bookkeeper not found', HttpStatus.NOT_FOUND);
    this.events.emit('bookkeeper.reviewed', {
      bookkeeperId: String(result._id),
      userId: String(result.userId),
      status,
      rejectionReason: result.rejectionReason ?? undefined,
    });
    return result;
  }

  async getMyProfile(userId: string) {
    const bookkeeper = await this.bookkeeperModel
      .findOne({ userId })
      .populate(
        'userId',
        'firstName lastName email phoneNumber profilePicture',
      );

    if (!bookkeeper) {
      throw new HttpException(
        'Bookkeeper profile not found',
        HttpStatus.NOT_FOUND,
      );
    }

    return bookkeeper;
  }

  /**
   * Decides which uploaded file (if any) belongs to item `i` of a JSON list.
   * Default: files are matched to items by position. If any item carries an
   * explicit `uploadIndex`, only those items receive a file, so a client can
   * attach one new file to the third item without re-sending the others.
   */
  private fileResolver(
    items: Array<{ uploadIndex?: number }>,
    files: Express.Multer.File[],
  ) {
    const explicit = items.some((item) => item.uploadIndex !== undefined);
    if (explicit) {
      for (const item of items) {
        if (item.uploadIndex !== undefined && !files[item.uploadIndex]) {
          throw new HttpException(
            `uploadIndex ${item.uploadIndex} has no matching uploaded file`,
            HttpStatus.BAD_REQUEST,
          );
        }
      }
    }
    return (index: number): Express.Multer.File | undefined =>
      explicit
        ? items[index].uploadIndex !== undefined
          ? files[items[index].uploadIndex]
          : undefined
        : files[index];
  }

  async updateMyProfile(
    userId: string,
    dto: UpdateMyBookkeeperProfileDto,
    files?: {
      uploadResume?: Express.Multer.File[];
      coverLetter?: Express.Multer.File[];
      uploadCoverLetter?: Express.Multer.File[];
      certificationFiles?: Express.Multer.File[];
      certificateDocuments?: Express.Multer.File[];
      profilePicture?: Express.Multer.File[];
      portfolioFiles?: Express.Multer.File[];
    },
  ) {
    const bookkeeper = await this.bookkeeperModel.findOne({ userId });
    if (!bookkeeper) {
      throw new HttpException(
        'Bookkeeper profile not found',
        HttpStatus.NOT_FOUND,
      );
    }

    const updateData: Record<string, unknown> = { ...dto };
    delete updateData.profilePicture;
    delete updateData.portfolioFiles;
    delete updateData.uploadResume;
    delete updateData.coverLetter;
    delete updateData.uploadCoverLetter;
    delete updateData.certificationFiles;
    delete updateData.certificateDocuments;

    // Validate all file groups before any remote uploads or database writes.
    const resume = files?.uploadResume?.[0];
    const cover = files?.coverLetter?.[0] ?? files?.uploadCoverLetter?.[0];
    const certificateFiles = files?.certificationFiles?.length
      ? files.certificationFiles
      : (files?.certificateDocuments ?? []);
    const pdfFiles = [
      resume,
      cover,
      ...certificateFiles,
      ...(files?.portfolioFiles ?? []),
    ].filter((file): file is Express.Multer.File => !!file);

    if (pdfFiles.some((file) => file.mimetype !== 'application/pdf')) {
      throw new HttpException(
        'Resume, cover letter, certification and portfolio files must be PDF',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (certificateFiles.length > (dto.certifications?.length ?? 0)) {
      throw new HttpException(
        'Each certification file needs a matching certifications JSON item',
        HttpStatus.BAD_REQUEST,
      );
    }
    if ((files?.portfolioFiles?.length ?? 0) > (dto.portfolio?.length ?? 0)) {
      throw new HttpException(
        'Each portfolio file needs a matching portfolio JSON item',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (
      files?.profilePicture?.[0] &&
      !files.profilePicture[0].mimetype.startsWith('image/')
    ) {
      throw new HttpException(
        'Profile picture must be an image',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (files?.profilePicture?.[0]) {
      updateData.profilePicture = (
        await fileUpload.uploadToS3(files.profilePicture[0])
      ).url;
    }
    if (resume) {
      updateData.uploadResume = (await fileUpload.uploadToS3(resume)).url;
    }
    if (cover) {
      const coverUrl = (await fileUpload.uploadToS3(cover)).url;
      updateData.coverLetterUrl = coverUrl;
      updateData.uploadCoverLetter = coverUrl;
    }
    if (dto.certifications) {
      const fileFor = this.fileResolver(dto.certifications, certificateFiles);
      updateData.certifications = await Promise.all(
        dto.certifications.map(async (item, index) => {
          const file = fileFor(index);
          const uploadedUrl = file
            ? (await fileUpload.uploadToS3(file)).url
            : undefined;
          // `uploadIndex` only routes the upload; it is never stored.
          const { uploadIndex: _routed, ...stored } = item;
          void _routed;
          return {
            ...stored,
            fileUrl: uploadedUrl ?? stored.fileUrl ?? stored.documentUrl,
            documentUrl: uploadedUrl ?? stored.documentUrl ?? stored.fileUrl,
          };
        }),
      );
    }

    const uploadedFiles = files?.portfolioFiles ?? [];
    if (uploadedFiles.length && !dto.portfolio) {
      throw new HttpException(
        'Portfolio JSON is required when portfolio files are uploaded',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (dto.portfolio) {
      if (uploadedFiles.length > dto.portfolio.length) {
        throw new HttpException(
          'Each portfolio file must have a matching portfolio item',
          HttpStatus.BAD_REQUEST,
        );
      }
      if (uploadedFiles.some((file) => file.mimetype !== 'application/pdf')) {
        throw new HttpException(
          'Portfolio files must be PDF documents',
          HttpStatus.BAD_REQUEST,
        );
      }
      const fileFor = this.fileResolver(dto.portfolio, uploadedFiles);
      updateData.portfolio = await Promise.all(
        dto.portfolio.map(async (item, index) => {
          const file = fileFor(index);
          const { uploadIndex: _routed, ...stored } = item;
          void _routed;
          return {
            ...stored,
            fileUrl: file
              ? (await fileUpload.uploadToS3(file)).url
              : stored.fileUrl,
          };
        }),
      );
    }

    const updated = await this.bookkeeperModel.findOneAndUpdate(
      { _id: bookkeeper._id, userId },
      { $set: updateData },
      { new: true, runValidators: true },
    );

    // Only display fields propagate to the account. `email` must NOT: it is the
    // sign-in identity (and password-reset target), so changing it from a
    // profile edit would let a stolen session take over the account without
    // re-verification. The profile's own `email` is just a contact address.
    const userFields = ['firstName', 'lastName', 'phoneNumber'] as const;
    const userUpdate: Record<string, unknown> = Object.fromEntries(
      userFields
        .filter((field) => dto[field] !== undefined)
        .map((field) => [field, dto[field]]),
    );
    if (updateData.profilePicture) {
      userUpdate.profilePicture = updateData.profilePicture;
    }
    if (Object.keys(userUpdate).length) {
      await this.userModel.findByIdAndUpdate(
        userId,
        { $set: userUpdate },
        {
          runValidators: true,
        },
      );
    }

    return updated?.populate(
      'userId',
      'firstName lastName email phoneNumber profilePicture',
    );
  }

  async submitApplication(userId: string) {
    const profile = await this.bookkeeperModel.findOne({ userId });
    if (!profile) {
      throw new HttpException(
        'Create a bookkeeper profile first',
        HttpStatus.NOT_FOUND,
      );
    }
    const missing: string[] = [];
    if (!profile.uploadResume) missing.push('uploadResume');
    if (!profile.skills?.length) missing.push('skills');
    if (profile.yearsOfExperience == null) missing.push('yearsOfExperience');
    if (!profile.educationalQualification?.trim())
      missing.push('educationalQualification');
    if (missing.length) {
      throw new HttpException(
        'Complete required fields: ' + missing.join(', '),
        HttpStatus.BAD_REQUEST,
      );
    }
    const submitted = await this.bookkeeperModel.findOneAndUpdate(
      {
        _id: profile._id,
        userId,
        $or: [
          { applicationStatus: { $ne: 'submitted' } },
          { status: BookkeeperStatus.REJECTED },
        ],
      },
      {
        $set: {
          applicationStatus: 'submitted',
          applicationSubmittedAt: new Date(),
          status: BookkeeperStatus.PENDING,
        },
        $unset: { rejectionReason: '', reviewedBy: '', reviewedAt: '' },
      },
      { new: true, runValidators: true },
    );
    if (!submitted) {
      throw new HttpException(
        'Application is already submitted',
        HttpStatus.CONFLICT,
      );
    }
    this.events.emit('bookkeeper.application_submitted', {
      bookkeeperId: String(submitted._id),
      userId: String(userId),
    });
    return submitted;
  }

  // Update - সব section এক method দিয়ে

  async updateBookkeeper(
    id: string,
    updateBookkeeperDto: UpdateBookkeeperDto,
    files?: {
      uploadResume?: Express.Multer.File[];
      uploadAssessment?: Express.Multer.File[];
    },
  ) {
    const updateData = { ...updateBookkeeperDto };
    const resumeFile = files?.uploadResume?.[0];
    const assessmentFile = files?.uploadAssessment?.[0];

    if (resumeFile) {
      const resume = await fileUpload.uploadToS3(resumeFile);
      updateData.uploadResume = resume.url;
    }

    if (assessmentFile) {
      const assessment = await fileUpload.uploadToS3(assessmentFile);
      updateData.uploadAssessment = assessment.url;
    }

    const bookkeeper = await this.bookkeeperModel.findByIdAndUpdate(
      id,
      {
        $set: updateData,
      },
      {
        new: true,
        runValidators: true,
      },
    );

    if (!bookkeeper) {
      throw new HttpException('Bookkeeper not found', HttpStatus.NOT_FOUND);
    }

    return bookkeeper;
  }

  // Delete

  async removeBookkeeper(id: string) {
    const bookkeeper = await this.bookkeeperModel.findByIdAndDelete(id);

    if (!bookkeeper) {
      throw new HttpException('Bookkeeper not found', HttpStatus.NOT_FOUND);
    }

    return bookkeeper;
  }

  async generateMyCv(userId: string) {
    const bookkeeper = await this.bookkeeperModel.findOne({ userId });
    if (!bookkeeper) {
      throw new HttpException(
        'Bookkeeper profile not found',
        HttpStatus.NOT_FOUND,
      );
    }
    return this.generateCvForBookkeeper(bookkeeper);
  }

  async generateCvById(bookkeeperId: string) {
    const bookkeeper = await this.bookkeeperModel.findById(bookkeeperId);
    if (!bookkeeper) {
      throw new HttpException('Bookkeeper not found', HttpStatus.NOT_FOUND);
    }
    return this.generateCvForBookkeeper(bookkeeper);
  }

  async refineMyCv(userId: string, dto: RefineCvDto) {
    const bookkeeper = await this.bookkeeperModel.findOne({ userId });
    if (!bookkeeper) {
      throw new HttpException(
        'Bookkeeper profile not found',
        HttpStatus.NOT_FOUND,
      );
    }
    return this.refineCvForBookkeeper(bookkeeper, dto);
  }

  async refineCvById(bookkeeperId: string, dto: RefineCvDto) {
    const bookkeeper = await this.bookkeeperModel.findById(bookkeeperId);
    if (!bookkeeper) {
      throw new HttpException('Bookkeeper not found', HttpStatus.NOT_FOUND);
    }
    return this.refineCvForBookkeeper(bookkeeper, dto);
  }

  private async getLatestEvaluation(userId: Types.ObjectId) {
    const latest = await this.submissionModel
      .findOne({ userId, calculationResult: { $ne: null } })
      .sort({ submittedAt: -1, updatedAt: -1 })
      .lean();
    return latest?.calculationResult ?? null;
  }

  private async generateCvForBookkeeper(bookkeeper: BookkeeperDocument) {
    const latestEvaluation = await this.getLatestEvaluation(bookkeeper.userId);
    const payload = buildBookkeeperAiProfilePayload(
      bookkeeper.toObject(),
      latestEvaluation,
    );
    const generatedCv = await this.aiService.generateCv(payload);
    const cvGeneratedAt = new Date();

    await this.bookkeeperModel.updateOne(
      { _id: bookkeeper._id },
      { $set: { generatedCv, cvGeneratedAt } },
    );

    return {
      bookkeeperId: bookkeeper._id,
      cvGeneratedAt,
      generatedCv,
    };
  }

  private async refineCvForBookkeeper(
    bookkeeper: BookkeeperDocument,
    dto: RefineCvDto,
  ) {
    const baseCv =
      dto.cv ?? (bookkeeper.generatedCv as AiCvDocument | undefined);
    if (!baseCv) {
      throw new HttpException(
        'No generated CV found. Please generate a CV first.',
        HttpStatus.BAD_REQUEST,
      );
    }

    const latestEvaluation = await this.getLatestEvaluation(bookkeeper.userId);
    const profile = buildBookkeeperAiProfilePayload(
      bookkeeper.toObject(),
      latestEvaluation,
    );

    const refinedCv = await this.aiService.refineCv({
      cv: baseCv,
      scope: dto.scope,
      index: dto.index,
      instruction: dto.instruction,
      profile,
    });
    const cvGeneratedAt = new Date();

    await this.bookkeeperModel.updateOne(
      { _id: bookkeeper._id },
      { $set: { generatedCv: refinedCv, cvGeneratedAt } },
    );

    return {
      bookkeeperId: bookkeeper._id,
      cvGeneratedAt,
      generatedCv: refinedCv,
    };
  }
}
