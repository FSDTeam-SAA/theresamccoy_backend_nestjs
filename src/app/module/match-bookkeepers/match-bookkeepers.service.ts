import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import config from '../../config';
import { AiService } from '../ai/ai.service';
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
import {
  AI_RERANK_LIMIT,
  buildMatchRankPayload,
  matchCacheKey,
  mergeAiRanking,
} from './match-ai';
import {
  MatchResult,
  MatchResultDocument,
} from './entities/match-result.entity';

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

interface MatchOptions {
  searchTerm?: string;
  page?: string;
  limit?: string;
}

@Injectable()
export class MatchBookkeepersService {
  private readonly logger = new Logger(MatchBookkeepersService.name);

  constructor(
    @InjectModel(Bookkeeper.name)
    private readonly bookkeeperModel: Model<BookkeeperDocument>,
    @InjectModel(Businesswoner.name)
    private readonly businesswonerModel: Model<BusinesswonerDocument>,
    @InjectModel(MatchResult.name)
    private readonly matchResults: Model<MatchResultDocument>,
    private readonly ai: AiService,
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

    const byRules = bookkeepers
      .map((bookkeeper) => this.calculateMatch(business, bookkeeper))
      .sort((a, b) => b.matchScore - a.matchScore);
    const ranked = await this.rerankWithAi(business, byRules);

    const page = Math.max(Number(options.page) || 1, 1);
    const limit = Math.min(Math.max(Number(options.limit) || 10, 1), 100);
    const total = ranked.length;
    const start = (page - 1) * limit;

    return {
      data: ranked.slice(start, start + limit),
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  /**
   * ADR-0003: the rule score pre-filters; Claude reranks the best candidates
   * and explains each match. Results are cached per business-profile version
   * and candidate set. If the AI is off or fails, the rule order is returned
   * unchanged, so matching never breaks.
   */
  private async rerankWithAi<
    T extends { bookkeeper: object; matchScore: number },
  >(business: BusinesswonerDocument, byRules: T[]) {
    const fallback = byRules.map((item) => ({ ...item, ai: null }));
    if (!config.ai.matchingEnabled || byRules.length === 0) return fallback;

    const top = byRules.slice(0, AI_RERANK_LIMIT);
    const profiles = top.map((item) => ({
      profile: item.bookkeeper as Record<string, unknown> & { _id: unknown },
      ruleScore: item.matchScore,
    }));
    const key = matchCacheKey(
      business,
      profiles.map((p) => String(p.profile._id as string)),
    );
    try {
      const cached = await this.matchResults
        .findOne({ businessId: business._id, key })
        .lean();
      const rankings =
        cached?.rankings.map((r) => ({
          candidate_id: String(r.bookkeeperId),
          score: r.score,
          reasons: r.reasons,
          skill_gaps: r.skillGaps,
        })) ?? (await this.fetchRankings(business, key, profiles));
      return mergeAiRanking(byRules, rankings);
    } catch (error) {
      this.logger.warn(
        `AI matching unavailable, using rule order: ${String(error)}`,
      );
      return fallback;
    }
  }

  private async fetchRankings(
    business: BusinesswonerDocument,
    key: string,
    profiles: {
      profile: Record<string, unknown> & { _id: unknown };
      ruleScore: number;
    }[],
  ) {
    const response = await this.ai.rankMatches(
      buildMatchRankPayload(business, profiles),
    );
    // Ignore any id the AI invented; keep only candidates we sent.
    const sent = new Set(profiles.map((p) => String(p.profile._id as string)));
    const rankings = response.results.filter((r) => sent.has(r.candidate_id));
    await this.matchResults
      .updateOne(
        { businessId: business._id, key },
        {
          $set: {
            rankings: rankings.map((r) => ({
              bookkeeperId: new Types.ObjectId(r.candidate_id),
              score: r.score,
              reasons: r.reasons,
              skillGaps: r.skill_gaps,
            })),
            expiresAt: new Date(Date.now() + CACHE_TTL_MS),
          },
        },
        { upsert: true },
      )
      // A failed cache write must not lose a good result.
      .catch((error: unknown) =>
        this.logger.warn(`Match cache write failed: ${String(error)}`),
      );
    return rankings;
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
