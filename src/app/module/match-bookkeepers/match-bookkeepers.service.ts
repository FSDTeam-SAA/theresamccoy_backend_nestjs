import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  Bookkeeper,
  BookkeeperDocument,
  BookkeeperStatus,
} from '../bookkeeper/entities/bookkeeper.entity';
import {
  Businesswoner,
  BusinesswonerDocument,
  BusinesswonerStatus,
} from '../businesswoner/entities/businesswoner.entity';
import { escapeSearch } from '../../helpers/buildWhereConditions';
import {
  listsOverlap,
  softwareMatches,
  workArrangementMatches,
} from './match-text';

interface MatchOptions {
  searchTerm?: string;
  page?: string;
  limit?: string;
}

@Injectable()
export class MatchBookkeepersService {
  constructor(
    @InjectModel(Bookkeeper.name)
    private readonly bookkeeperModel: Model<BookkeeperDocument>,
    @InjectModel(Businesswoner.name)
    private readonly businesswonerModel: Model<BusinesswonerDocument>,
  ) {}

  async getMatches(userId: string, options: MatchOptions) {
    const business = await this.businesswonerModel.findOne({
      userId,
      status: BusinesswonerStatus.APPROVED,
    });

    if (!business) {
      throw new HttpException(
        'Approved business owner application not found',
        HttpStatus.FORBIDDEN,
      );
    }

    const searchTerm =
      typeof options.searchTerm === 'string' ? options.searchTerm.trim() : '';
    const search = searchTerm
      ? {
          $or: [
            'firstName',
            'lastName',
            'city',
            'state',
            'industryExperience',
          ].map((field) => ({
            // Escape user input: a raw regex allows ReDoS and pattern injection.
            [field]: { $regex: escapeSearch(searchTerm), $options: 'i' },
          })),
        }
      : {};

    const bookkeepers = await this.bookkeeperModel
      .find({ $and: [{ status: BookkeeperStatus.APPROVED }, search] })
      .populate('userId', 'profilePicture')
      .lean();

    const ranked = bookkeepers
      .map((bookkeeper) => this.calculateMatch(business, bookkeeper))
      .sort((a, b) => b.matchScore - a.matchScore);

    const page = Math.max(Number(options.page) || 1, 1);
    const limit = Math.min(Math.max(Number(options.limit) || 10, 1), 100);
    const total = ranked.length;
    const start = (page - 1) * limit;

    return {
      data: ranked.slice(start, start + limit),
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  private calculateMatch(business: BusinesswonerDocument, bookkeeper: object) {
    const profile = bookkeeper as Record<string, unknown>;
    return scoreMatch(business, profile, bookkeeper);
  }
}

/** Weighted rule score used to rank (and, with AI matching, pre-filter) candidates. */
export function scoreMatch<T>(
  business: Pick<
    Businesswoner,
    | 'industry'
    | 'servicesYouAreLookingFor'
    | 'engagementTypes'
    | 'currentSystem'
    | 'onsiteOrVirtual'
    | 'supportType'
  >,
  profile: Record<string, unknown>,
  bookkeeper: T,
) {
  let score = 0;
  const matchedOn: string[] = [];

  if (listsOverlap([business.industry], [profile.industryExperience])) {
    score += 25;
    matchedOn.push('Industry experience');
  }

  if (
    listsOverlap(
      [
        ...(business.servicesYouAreLookingFor ?? []),
        ...(business.engagementTypes ?? []),
      ],
      [profile.bookkeepingselect, profile.specialyTrackInterest],
    )
  ) {
    score += 30;
    matchedOn.push('Bookkeeping services');
  }

  if (softwareMatches(business.currentSystem, profile)) {
    score += 20;
    matchedOn.push('Accounting software');
  }

  if (
    workArrangementMatches(business.onsiteOrVirtual, profile.workArrangement)
  ) {
    score += 15;
    matchedOn.push('Work arrangement');
  }

  if (listsOverlap([business.supportType], [profile.engagmentType])) {
    score += 10;
    matchedOn.push('Engagement type');
  }

  return { bookkeeper, matchScore: score, matchedOn };
}
