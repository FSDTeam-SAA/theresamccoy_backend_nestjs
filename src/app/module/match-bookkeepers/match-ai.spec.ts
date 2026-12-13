import { Types } from 'mongoose';
import {
  AI_RERANK_LIMIT,
  buildMatchRankPayload,
  matchCacheKey,
  mergeAiRanking,
} from './match-ai';
import { MatchBookkeepersService } from './match-bookkeepers.service';

const bk = (n: number, extra: Record<string, unknown> = {}) => ({
  _id: new Types.ObjectId(),
  firstName: `First${n}`,
  lastName: `Last${n}`,
  email: `bk${n}@example.com`,
  phoneNumber: '+1 212 555 0148',
  hourlyRate: 65,
  resume: 'https://files.example/resume.pdf',
  professionalTitle: 'Senior Bookkeeper',
  yearsOfExperience: 6,
  industryExperience: 'Retail & e-commerce, Real estate & property mgmt',
  bookkeepingselect: ['Payroll processing'],
  specialyTrackInterest: 'AI tools; Financial reporting track',
  quiceBooksOnline: 'Advanced',
  xero: 'Not used',
  certifications: [{ title: 'QuickBooks ProAdvisor', fileUrl: 'https://x' }],
  workArrangement: 'Remote',
  engagmentType: 'Part-time',
  ...extra,
});

const business = {
  _id: new Types.ObjectId(),
  updatedAt: new Date('2026-12-01T00:00:00Z'),
  industry: 'Retail',
  servicesYouAreLookingFor: ['Payroll'],
  engagementTypes: ['Financial Reporting'],
  currentSystem: 'QuickBooks Online',
  onsiteOrVirtual: 'Virtual preferred',
  supportType: 'Part-time',
  fullName: 'Sarah Lee',
  businessEmail: 'sarah@acme.example',
  businessPhoneNumber: '+1 999 999 9999',
};

describe('buildMatchRankPayload', () => {
  it('sends profile facts only: no names, contact details, rates or files', () => {
    const candidate = bk(1);
    const payload = buildMatchRankPayload(business, [
      { profile: candidate, ruleScore: 70 },
    ]);
    const json = JSON.stringify(payload);

    for (const secret of [
      'First1',
      'Last1',
      'bk1@example.com',
      '555 0148',
      'files.example',
      'Sarah Lee',
      'sarah@acme.example',
      '999 9999',
    ])
      expect(json).not.toContain(secret);
    expect(json).not.toContain('65');
    expect(payload.candidates[0]).toMatchObject({
      candidate_id: String(candidate._id),
      professional_title: 'Senior Bookkeeper',
      years_experience: 6,
      industries: ['Retail & e-commerce', 'Real estate & property mgmt'],
      skills: ['Payroll processing'],
      software: [{ name: 'QuickBooks Online', level: 'Advanced' }],
      certifications: ['QuickBooks ProAdvisor'],
      specialty_tracks: ['AI tools', 'Financial reporting track'],
      rule_score: 70,
    });
    expect(payload.business).toMatchObject({
      industry: 'Retail',
      current_system: 'QuickBooks Online',
      services: ['Payroll'],
    });
  });

  it('leaves out software the bookkeeper does not use', () => {
    const payload = buildMatchRankPayload(business, [
      { profile: bk(1), ruleScore: 0 },
    ]);
    expect(payload.candidates[0].software.map((s) => s.name)).toEqual([
      'QuickBooks Online',
    ]);
  });
});

describe('matchCacheKey', () => {
  const ids = ['b', 'a', 'c'];

  it('ignores candidate order', () => {
    expect(matchCacheKey(business, ids)).toBe(
      matchCacheKey(business, ['a', 'c', 'b']),
    );
  });

  it('changes when the business profile or the candidate set changes', () => {
    const base = matchCacheKey(business, ids);
    expect(
      matchCacheKey({ ...business, updatedAt: new Date('2026-12-02') }, ids),
    ).not.toBe(base);
    expect(matchCacheKey(business, [...ids, 'd'])).not.toBe(base);
  });
});

describe('mergeAiRanking', () => {
  const items = [1, 2, 3, 4].map((n) => ({
    bookkeeper: { _id: `bk${n}` },
    matchScore: 100 - n * 10,
  }));

  it('orders AI-ranked candidates by AI score, then everyone else in rule order', () => {
    const merged = mergeAiRanking(items, [
      { candidate_id: 'bk3', score: 95, reasons: ['r'], skill_gaps: [] },
      { candidate_id: 'bk1', score: 60, reasons: [], skill_gaps: ['g'] },
    ]);
    expect(merged.map((m) => m.bookkeeper._id)).toEqual([
      'bk3',
      'bk1',
      'bk2',
      'bk4',
    ]);
    expect(merged[0].ai).toEqual({ score: 95, reasons: ['r'], skillGaps: [] });
    expect(merged[2].ai).toBeNull();
  });

  it('breaks AI score ties with the rule score', () => {
    const merged = mergeAiRanking(items, [
      { candidate_id: 'bk2', score: 80, reasons: [], skill_gaps: [] },
      { candidate_id: 'bk1', score: 80, reasons: [], skill_gaps: [] },
    ]);
    expect(merged.map((m) => m.bookkeeper._id).slice(0, 2)).toEqual([
      'bk1',
      'bk2',
    ]);
  });
});

describe('MatchBookkeepersService AI rerank', () => {
  function setup(
    opts: {
      cachedFor?: (candidates: ReturnType<typeof bk>[]) => unknown;
      aiError?: boolean;
    } = {},
  ) {
    const candidates = Array.from({ length: 25 }, (_, i) =>
      bk(i, {
        // Rule order: lower index scores higher.
        quiceBooksOnline: i < 5 ? 'Advanced' : 'Not used',
      }),
    );
    const bookkeeperModel = {
      find: jest.fn(() => ({
        populate: () => ({ lean: () => Promise.resolve(candidates) }),
      })),
    };
    const businessModel = {
      findOne: jest.fn(() =>
        Promise.resolve({ ...business, status: 'approved' }),
      ),
    };
    const matchResults = {
      findOne: jest.fn(() => ({
        lean: () => Promise.resolve(opts.cachedFor?.(candidates) ?? null),
      })),
      updateOne: jest.fn(() => Promise.resolve({})),
    };
    const ai = {
      rankMatches: jest.fn(
        (payload: { candidates: { candidate_id: string }[] }) =>
          opts.aiError
            ? Promise.reject(new Error('down'))
            : Promise.resolve({
                business_id: 'x',
                results: [
                  ...payload.candidates
                    .slice()
                    .reverse()
                    .map((c, i) => ({
                      candidate_id: c.candidate_id,
                      score: 50 + i,
                      reasons: [`reason ${i}`],
                      skill_gaps: [],
                    })),
                  // The AI invents an id we never sent; it must be ignored.
                  {
                    candidate_id: String(new Types.ObjectId()),
                    score: 100,
                    reasons: [],
                    skill_gaps: [],
                  },
                ],
              }),
      ),
    };
    const service = new MatchBookkeepersService(
      bookkeeperModel as never,
      businessModel as never,
      matchResults as never,
      ai as never,
    );
    return { service, ai, matchResults, candidates };
  }

  it('reranks only the top candidates, caches the result and ignores invented ids', async () => {
    const { service, ai, matchResults } = setup();

    const result = await service.getMatches('user', { limit: '50' });

    expect(ai.rankMatches).toHaveBeenCalledTimes(1);
    expect(ai.rankMatches.mock.calls[0][0].candidates).toHaveLength(
      AI_RERANK_LIMIT,
    );
    const stored = (
      matchResults.updateOne.mock.calls[0] as unknown as [
        unknown,
        { $set: { rankings: unknown[] } },
      ]
    )[1].$set.rankings;
    expect(stored).toHaveLength(AI_RERANK_LIMIT);
    const withAi = result.data.filter((d) => d.ai);
    expect(withAi).toHaveLength(AI_RERANK_LIMIT);
    expect(result.data).toHaveLength(25);
    // AI-ranked first, then the 5 it never saw.
    expect(result.data.slice(AI_RERANK_LIMIT).every((d) => d.ai === null)).toBe(
      true,
    );
  });

  it('serves a cached ranking without calling the AI', async () => {
    const { service, ai } = setup({
      cachedFor: (candidates) => ({
        rankings: [
          {
            bookkeeperId: candidates[7]._id,
            score: 99,
            reasons: ['Cached reason'],
            skillGaps: [],
          },
        ],
      }),
    });

    const result = await service.getMatches('user', {});

    expect(ai.rankMatches).not.toHaveBeenCalled();
    expect(result.data[0].ai).toEqual({
      score: 99,
      reasons: ['Cached reason'],
      skillGaps: [],
    });
  });

  it('falls back to the rule order when the AI fails', async () => {
    const { service } = setup({ aiError: true });

    const result = await service.getMatches('user', { limit: '50' });

    expect(result.data.every((d) => d.ai === null)).toBe(true);
    const scores = result.data.map((d) => d.matchScore);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
  });
});
