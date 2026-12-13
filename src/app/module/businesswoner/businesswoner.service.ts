import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import buildWhereConditions from 'src/app/helpers/buildWhereConditions';
import paginationHelper, { IOptions } from 'src/app/helpers/pagenation';
import { IFilterParams } from 'src/app/helpers/pick';
import { User, UserDocument } from '../user/entities/user.entity';
import { DomainEvents } from '../../events/domain-events';
import { CreateBusinesswonerDto } from './dto/create-businesswoner.dto';
import { UpdateBusinesswonerDto } from './dto/update-businesswoner.dto';
import {
  Businesswoner,
  BusinesswonerDocument,
  BusinesswonerStatus,
} from './entities/businesswoner.entity';

/** Answers the matcher reads; changing one after approval needs an admin look. */
export const MATCHING_FIELDS = [
  'industry',
  'supportType',
  'engagementTypes',
  'onsiteOrVirtual',
  'currentSystem',
  'servicesYouAreLookingFor',
] as const;

const sameValue = (a: unknown, b: unknown) => {
  const norm = (v: unknown) =>
    Array.isArray(v)
      ? JSON.stringify([...v].map(String).sort())
      : JSON.stringify(v ?? null);
  return norm(a) === norm(b);
};

/** Matching fields the update sets to a different value. */
export function matchingFieldsChanged(
  current: Partial<Record<string, unknown>>,
  dto: Partial<Record<string, unknown>>,
): string[] {
  return MATCHING_FIELDS.filter(
    (field) =>
      field in dto &&
      dto[field] !== undefined &&
      !sameValue(current[field], dto[field]),
  );
}

@Injectable()
export class BusinesswonerService {
  constructor(
    @InjectModel(Businesswoner.name)
    private readonly businesswonerModel: Model<BusinesswonerDocument>,

    @InjectModel(User.name)
    private readonly userModel: Model<UserDocument>,

    private readonly events: DomainEvents,
  ) {}

  async createBusinesswoner(
    userId: string,
    createBusinesswonerDto: CreateBusinesswonerDto,
  ) {
    const user = await this.userModel.findById(userId);
    if (!user) throw new HttpException('User not found', HttpStatus.NOT_FOUND);

    if (user.role !== 'business')
      throw new HttpException(
        'Only business user can create businesswoner',
        HttpStatus.FORBIDDEN,
      );

    const result = await this.businesswonerModel.create({
      ...createBusinesswonerDto,
      userId,
    });
    this.events.emit('business.application_submitted', {
      businessId: String(result._id),
      userId: String(userId),
      businessName: result.businessName,
    });
    return result;
  }

  async getAllBusinesswoner(params: IFilterParams, options: IOptions) {
    const { skip, limit, page, sortBy, sortOrder } = paginationHelper(options);
    const whenCondition = buildWhereConditions(params, [
      'fullName',
      'businessName',
      'businessEmail',
      'businessPhoneNumber',
      'status',
    ]);
    const result = await this.businesswonerModel
      .find(whenCondition)
      .skip(skip)
      .limit(limit)
      .sort({
        [sortBy]: sortOrder,
      })
      .exec();
    const total = await this.businesswonerModel.countDocuments(whenCondition);
    return {
      data: result,
      meta: {
        total,
        page,
        limit,
      },
    };
  }

  async getBusinesswonerById(id: string) {
    const result = await this.businesswonerModel.findById(id);
    if (!result)
      throw new HttpException('Businesswoner not found', HttpStatus.NOT_FOUND);
    return result;
  }

  async getMyProfile(userId: string) {
    const result = await this.businesswonerModel.findOne({ userId });
    if (!result)
      throw new HttpException(
        'Businesswoner profile not found',
        HttpStatus.NOT_FOUND,
      );
    return result;
  }

  async updateMyProfile(userId: string, dto: UpdateBusinesswonerDto) {
    const current = await this.businesswonerModel.findOne({ userId }).lean();
    if (!current)
      throw new HttpException(
        'Businesswoner profile not found',
        HttpStatus.NOT_FOUND,
      );

    const changedFields =
      current.status === BusinesswonerStatus.APPROVED
        ? matchingFieldsChanged(
            current as unknown as Record<string, unknown>,
            dto as Record<string, unknown>,
          )
        : [];
    const update: Record<string, unknown> = { ...dto };
    if (changedFields.length) {
      update.needsReview = true;
      update.changedFields = [
        ...new Set([...(current.changedFields ?? []), ...changedFields]),
      ];
    }

    const result = await this.businesswonerModel.findOneAndUpdate(
      { userId },
      { $set: update },
      { new: true, runValidators: true },
    );
    if (!result)
      throw new HttpException(
        'Businesswoner profile not found',
        HttpStatus.NOT_FOUND,
      );

    if (changedFields.length) {
      this.events.emit('business.profile_changed', {
        businessId: String(result._id),
        userId: String(result.userId),
        businessName: result.businessName,
        changedFields,
      });
    }
    return result;
  }

  async approveBusinesswoner(id: string, adminId: string) {
    const result = await this.businesswonerModel.findByIdAndUpdate(
      id,
      {
        $set: {
          status: BusinesswonerStatus.APPROVED,
          approvedBy: adminId,
          approvedAt: new Date(),
          needsReview: false,
          changedFields: [],
        },
      },
      { new: true, runValidators: true },
    );

    if (!result)
      throw new HttpException('Businesswoner not found', HttpStatus.NOT_FOUND);

    this.events.emit('business.reviewed', {
      businessId: String(result._id),
      userId: String(result.userId),
      status: 'approved',
    });
    return result;
  }

  async rejectBusinesswoner(id: string, adminId: string) {
    const result = await this.businesswonerModel.findByIdAndUpdate(
      id,
      {
        $set: {
          status: BusinesswonerStatus.REJECTED,
          rejectedBy: adminId,
          rejectedAt: new Date(),
          needsReview: false,
          changedFields: [],
        },
      },
      { new: true, runValidators: true },
    );

    if (!result)
      throw new HttpException('Businesswoner not found', HttpStatus.NOT_FOUND);

    this.events.emit('business.reviewed', {
      businessId: String(result._id),
      userId: String(result.userId),
      status: 'rejected',
    });
    return result;
  }

  async updateBusinesswoner(
    id: string,
    updateBusinesswonerDto: UpdateBusinesswonerDto,
  ) {
    const result = await this.businesswonerModel.findByIdAndUpdate(
      id,
      updateBusinesswonerDto,
      { new: true },
    );
    if (!result)
      throw new HttpException('Businesswoner not found', HttpStatus.NOT_FOUND);
    return result;
  }

  async deleteBusinesswoner(id: string) {
    const result = await this.businesswonerModel.findByIdAndDelete(id);
    if (!result)
      throw new HttpException('Businesswoner not found', HttpStatus.NOT_FOUND);
    return result;
  }
}
