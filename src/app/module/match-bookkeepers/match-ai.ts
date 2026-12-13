import { createHash } from 'node:crypto';
import {
  SOFTWARE_LABELS,
  parseYearsExperience,
  splitList,
} from '../ai/ai-payload.mapper';
import type { AiMatchRankRequest, AiCandidateRanking } from '../ai/ai.types';
import type { Bookkeeper } from '../bookkeeper/entities/bookkeeper.entity';
import type { Businesswoner } from '../businesswoner/entities/businesswoner.entity';
import { usesSoftware } from './match-text';

/** Candidates the AI reranks per business (ADR-0003). */
export const AI_RERANK_LIMIT = 20;

type Profile = Partial<Bookkeeper> & { _id: unknown };
type Business = Partial<Businesswoner> & { _id: unknown; updatedAt?: Date };

const text = (value: unknown, max = 2000) =>
  typeof value === 'string' ? value.trim().slice(0, max) : '';
const list = (values: unknown, max: number) =>
  splitList(values)
    .flatMap((v) => v.split(';'))
    .map((v) => v.trim().slice(0, 200))
    .filter(Boolean)
    .slice(0, max);

/**
 * Cache key: changes when the business edits its profile or when the set of
 * pre-filtered candidates changes (new approvals, profile edits that move the
 * rule ranking).
 */
export function matchCacheKey(business: Business, candidateIds: string[]) {
  const ids = [...candidateIds].sort().join(',');
  const digest = createHash('sha256').update(ids).digest('hex').slice(0, 24);
  return `${business.updatedAt ? new Date(business.updatedAt).toISOString() : 'v0'}|${digest}`;
}

/** Profile facts only: no names, contact details, rates or files leave the platform. */
export function buildMatchRankPayload(
  business: Business,
  candidates: { profile: Profile; ruleScore: number }[],
): AiMatchRankRequest {
  return {
    business: {
      business_id: String(business._id),
      industry: text(business.industry),
      services: list(business.servicesYouAreLookingFor, 30),
      engagement_types: list(business.engagementTypes, 30),
      current_system: text(business.currentSystem),
      work_arrangement: text(business.onsiteOrVirtual),
      support_type: text(business.supportType),
      monthly_transaction_volume: text(business.monthlyTransactionVolume),
      where_they_stand: list(business.whereDoYouStandToday, 20),
      notes: text(business.anythingElse),
    },
    candidates: candidates.map(({ profile, ruleScore }) => ({
      candidate_id: String(profile._id as string),
      professional_title: text(profile.professionalTitle, 200),
      years_experience: Math.min(
        Math.max(parseYearsExperience(profile), 0),
        80,
      ),
      industries: list(profile.industryExperience, 30),
      skills: list(profile.bookkeepingselect, 50),
      software: SOFTWARE_LABELS.filter(([field]) =>
        usesSoftware(profile[field]),
      )
        .map(([field, name]) => ({ name, level: text(profile[field], 50) }))
        .slice(0, 30),
      certifications: (profile.certifications ?? [])
        .map((c) => text(c.title, 200))
        .filter(Boolean)
        .slice(0, 30),
      specialty_tracks: list(profile.specialyTrackInterest, 20),
      work_arrangement: text(profile.workArrangement),
      engagement_type: text(profile.engagmentType),
      rule_score: Math.min(Math.max(ruleScore, 0), 100),
    })),
  };
}

export type AiMatchInfo = {
  score: number;
  reasons: string[];
  skillGaps: string[];
};

/**
 * Final order: AI-ranked candidates by AI score (rule score breaks ties), then
 * everyone the AI did not see, in rule order.
 */
export function mergeAiRanking<
  T extends { bookkeeper: { _id?: unknown }; matchScore: number },
>(
  ranked: T[],
  rankings: Pick<
    AiCandidateRanking,
    'candidate_id' | 'score' | 'reasons' | 'skill_gaps'
  >[],
): (T & { ai: AiMatchInfo | null })[] {
  const byId = new Map(rankings.map((r) => [r.candidate_id, r]));
  const withAi = ranked.map((item) => {
    const r = byId.get(String(item.bookkeeper._id));
    return {
      ...item,
      ai: r
        ? { score: r.score, reasons: r.reasons, skillGaps: r.skill_gaps }
        : null,
    };
  });
  const seen = withAi
    .filter((i) => i.ai)
    .sort((a, b) => b.ai!.score - a.ai!.score || b.matchScore - a.matchScore);
  const unseen = withAi.filter((i) => !i.ai);
  return [...seen, ...unseen];
}
