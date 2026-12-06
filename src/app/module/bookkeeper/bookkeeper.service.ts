import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';

import buildWhereConditions from 'src/app/helpers/buildWhereConditions';
import paginationHelper, { IOptions } from 'src/app/helpers/pagenation';
import { IFilterParams } from 'src/app/helpers/pick';

import { User, UserDocument } from '../user/entities/user.entity';
import {
  ApplicationSubmission,
  ApplicationSubmissionDocument,
} from '../application/entities/application-submission.entity';
import { AiService } from '../ai/ai.service';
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

import { UpdateBookkeeperDto } from './dto/update-bookkeeper.dto';
import { UpdateMyBookkeeperProfileDto } from './dto/bookkeeper-profile.dto';

import { fileUpload } from 'src/app/helpers/fileUploder';
import {
  Bookkeeper,
  BookkeeperDocument,
  BookkeeperStatus,
} from './entities/bookkeeper.entity';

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
  ) {}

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
    requesterRole?: string,
  ) {
    const { limit, page, skip, sortBy, sortOrder } = paginationHelper(options);

    const extraConditions: Record<string, unknown> = {};
    if (requesterRole !== 'admin') {
      extraConditions.status = BookkeeperStatus.APPROVED;
    }

    const whereCondition = buildWhereConditions(
      params,
      [
        'firstName',
        'lastName',
        'email',
        'phoneNumber',
        'city',
        'state',
        ...(requesterRole === 'admin' ? ['status'] : []),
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

  // Get Single - সব data একসাথে

  async getSingleBookkeeper(id: string) {
    const bookkeeper = await this.bookkeeperModel.findById(id);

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
              : undefined,
        },
      },
      { new: true, runValidators: true },
    );
    if (!result)
      throw new HttpException('Bookkeeper not found', HttpStatus.NOT_FOUND);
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

  async updateMyProfile(
    userId: string,
    dto: UpdateMyBookkeeperProfileDto,
    files?: {
      profilePicture?: Express.Multer.File[];
      portfolioFiles?: Express.Multer.File[];
      uploadResume?: Express.Multer.File[];
      uploadCoverLetter?: Express.Multer.File[];
      certificateDocuments?: Express.Multer.File[];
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
    delete updateData.uploadCoverLetter;
    delete updateData.certificateDocuments;

    const profilePicture = files?.profilePicture?.[0];
    if (profilePicture) {
      if (!profilePicture.mimetype.startsWith('image/')) {
        throw new HttpException(
          'Profile picture must be an image',
          HttpStatus.BAD_REQUEST,
        );
      }
      updateData.profilePicture = (
        await fileUpload.uploadToS3(profilePicture)
      ).url;
    }

    const resumeFile = files?.uploadResume?.[0];
    if (resumeFile) {
      updateData.uploadResume = (await fileUpload.uploadToS3(resumeFile)).url;
    }

    const coverLetterFile = files?.uploadCoverLetter?.[0];
    if (coverLetterFile) {
      updateData.uploadCoverLetter = (
        await fileUpload.uploadToS3(coverLetterFile)
      ).url;
    }

    const uploadedCertDocs = files?.certificateDocuments ?? [];
    if (uploadedCertDocs.length && !dto.certifications) {
      throw new HttpException(
        'Certifications JSON is required when certificate documents are uploaded',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (dto.certifications) {
      if (uploadedCertDocs.length > dto.certifications.length) {
        throw new HttpException(
          'Each certificate document must have a matching certification item',
          HttpStatus.BAD_REQUEST,
        );
      }
      updateData.certifications = await Promise.all(
        dto.certifications.map(async (item, index) => ({
          ...item,
          documentUrl: uploadedCertDocs[index]
            ? (await fileUpload.uploadToS3(uploadedCertDocs[index])).url
            : item.documentUrl,
        })),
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
      updateData.portfolio = await Promise.all(
        dto.portfolio.map(async (item, index) => ({
          ...item,
          fileUrl: uploadedFiles[index]
            ? (await fileUpload.uploadToS3(uploadedFiles[index])).url
            : item.fileUrl,
        })),
      );
    }

    const updated = await this.bookkeeperModel.findOneAndUpdate(
      { _id: bookkeeper._id, userId },
      { $set: updateData },
      { new: true, runValidators: true },
    );

    const userFields = [
      'firstName',
      'lastName',
      'email',
      'phoneNumber',
    ] as const;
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
