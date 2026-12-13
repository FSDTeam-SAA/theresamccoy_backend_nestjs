import { Types } from 'mongoose';
import {
  buildAssessmentEvaluatePayload,
  buildBookkeeperAiProfilePayload,
  collectSoftwareSkills,
  parseYearsExperience,
  toEmploymentType,
} from './ai-payload.mapper';
import { AiService } from './ai.service';

describe('AI payload mapper & service', () => {
  it('parses years of experience from numeric or text fields', () => {
    expect(parseYearsExperience({ yearsOfExperience: 6 })).toBe(6);
    expect(parseYearsExperience({ experience: '8+ years' })).toBe(8);
    expect(parseYearsExperience({})).toBe(0);
  });

  it('maps engagement types to the two values the AI service accepts', () => {
    expect(toEmploymentType('Full-time')).toBe('full_time');
    expect(toEmploymentType('Part-time')).toBe('part_time');
    expect(toEmploymentType('Hourly')).toBe('part_time');
    expect(toEmploymentType(undefined)).toBe('part_time');
  });

  it('collects non-empty software skills and deduplicates', () => {
    const skills = collectSoftwareSkills({
      quiceBooksOnline: 'Advanced',
      xero: 'none',
      gusto: 'Intermediate',
      aiTools: 'ChatGPT, Claude',
      skills: ['QuickBooks Online', 'Month-end Close'],
    });

    expect(skills).toEqual([
      'QuickBooks Online',
      'Gusto',
      'ChatGPT',
      'Claude',
      'Month-end Close',
    ]);
  });

  it('builds assessment/evaluate payload from form + submission + bookkeeper', () => {
    const q1Id = new Types.ObjectId();
    const q2Id = new Types.ObjectId();
    const subQId = new Types.ObjectId();

    const payload = buildAssessmentEvaluatePayload({
      userId: 'cand-0001',
      submission: {
        userId: new Types.ObjectId(),
        formId: new Types.ObjectId(),
        formVersion: 1,
        candidateName: 'Jordan Rivera',
        date: new Date(),
        positionName: 'Senior Bookkeeper',
        time: 45,
        status: 'draft' as never,
        score: 0,
        calculationResult: null,
        submittedAt: null,
        adminNote: '',
        attempt: 1,
        startedAt: null,
        deadlineAt: null,
        autoSubmitted: false,
        integrityEvents: [],
        integrityFlagged: false,
        scoringStatus: 'scored',
        answers: [
          {
            questionId: q1Id,
            value: 'a',
            subAnswers: [],
            tableAnswers: [],
            calculatedValue: null,
          },
          {
            questionId: q2Id,
            value: null,
            subAnswers: [{ subQuestionId: subQId, value: 'Credit' }],
            tableAnswers: [],
            calculatedValue: null,
          },
        ],
      },
      form: {
        title: 'Assessment',
        description: '',
        status: 'published' as never,
        version: 1,
        durationMinutes: 30,
        timed: false,
        benchmarkScore: 70,
        isActive: true,
        sections: [
          {
            sectionNumber: 1,
            title: 'Math',
            description: '',
            order: 1,
            questions: [
              {
                _id: q1Id,
                number: '1',
                title: 'An invoice of $21,125.00 carries a 15% service fee.',
                description: '',
                type: 'radio' as never,
                required: true,
                placeholder: '',
                options: [
                  { label: '$3,168.75', value: 'a' },
                  { label: '$3,000.00', value: 'b' },
                ],
                subQuestions: [],
                columns: [],
                rows: [],
                results: [],
                order: 1,
              } as never,
              {
                _id: q2Id,
                number: '2',
                title: 'Debits & Credits',
                description: '',
                type: 'sub_question' as never,
                required: true,
                placeholder: '',
                options: [],
                subQuestions: [
                  {
                    _id: subQId,
                    label: 'a',
                    question:
                      'What is the normal balance of a revenue account?',
                    type: 'radio' as never,
                    required: true,
                    options: [
                      { label: 'Credit', value: 'Credit' },
                      { label: 'Debit', value: 'Debit' },
                    ],
                  } as never,
                ],
                columns: [],
                rows: [],
                results: [],
                order: 2,
              } as never,
            ],
          },
        ],
      },
      bookkeeper: {
        professionalTitle: 'Senior Bookkeeper',
        yearsOfExperience: 6,
        industryExperience: 'Retail, Restaurants',
        bookkeeperBackground: 'Six years managing full-cycle bookkeeping.',
        quiceBooksOnline: 'Advanced',
        certifications: [{ title: 'QuickBooks Online ProAdvisor', year: 2024 }],
        education: 'B.S. in Accounting',
        availability: '25 hours per week',
        engagmentType: 'part_time',
      },
    });

    expect(payload.candidate_id).toBe('cand-0001');
    expect(payload.application_data.industries_served).toEqual([
      'Retail',
      'Restaurants',
    ]);
    expect(payload.question_answer).toEqual([
      {
        question: 'An invoice of $21,125.00 carries a 15% service fee.',
        options: ['$3,168.75', '$3,000.00'],
        selected_option: '$3,168.75',
      },
      {
        question: 'What is the normal balance of a revenue account?',
        options: ['Credit', 'Debit'],
        selected_option: 'Credit',
      },
    ]);
  });

  it('builds bookkeeper AI profile payload with latest evaluation highlights', () => {
    const profile = buildBookkeeperAiProfilePayload(
      {
        _id: new Types.ObjectId('6417b9f4b9f4b9f4b9f4b9f4'),
        firstName: 'Jordan',
        lastName: 'Rivera',
        industryExperience: 'Retail, SaaS',
        skills: ['Xero'],
        availabilityDays: ['Monday', 'Tuesday'],
        hourlyRate: 85,
      },
      {
        skills_assessment_highlights: ['Overall assessment score: 72.22'],
        in_her_own_words: '"Six years managing books"',
        professional_summary: 'Experienced bookkeeper',
      },
    );

    expect(profile._id).toBe('6417b9f4b9f4b9f4b9f4b9f4');
    expect(profile.industryExperience).toEqual(['Retail', 'SaaS']);
    expect(profile.assessmentHighlights).toEqual([
      'Overall assessment score: 72.22',
    ]);
    expect(profile.ownWordsQuote).toBe('"Six years managing books"');
    expect(profile.professionalBio).toBe('Experienced bookkeeper');
  });

  it('calls axios endpoints cleanly in AiService', async () => {
    const service = new AiService();
    const postSpy = jest
      .spyOn((service as unknown as { http: { post: jest.Mock } }).http, 'post')
      .mockResolvedValueOnce({
        data: {
          candidate_id: 'cand-0001',
          scores: {
            overall_score: 72.22,
            correct_answers: 13,
            total_questions: 18,
            skill_areas: {},
          },
          question_results: [],
          skill_gaps: [],
          core_competencies: [],
          skills_assessment_highlights: [],
          professional_summary: 'Summary',
          in_her_own_words: 'Quote',
        },
      });

    const res = await service.evaluateAssessment({
      candidate_id: 'cand-0001',
      candidate_name: 'Jordan Rivera',
      application_data: {
        professional_title: 'Senior Bookkeeper',
        years_experience: 6,
        industries_served: [],
        professional_experience: '',
        software_skills: [],
        certifications: [],
        education: '',
        availability: '',
        employment_type: '',
      },
      question_answer: [],
    });

    expect(postSpy).toHaveBeenCalledWith(
      '/api/v1/assessment/evaluate',
      expect.objectContaining({ candidate_id: 'cand-0001' }),
    );
    expect(res.scores.overall_score).toBe(72.22);
  });
  describe('refineCv response shapes', () => {
    const cv = { headline: 'Senior Bookkeeper', summary: 'Refined' };
    const request = {
      cv,
      scope: 'summary',
      instruction: 'Shorter',
      profile: { _id: 'p1' },
    } as never;
    const refineWith = async (body: unknown) => {
      const service = new AiService();
      jest
        .spyOn(
          (service as unknown as { http: { post: jest.Mock } }).http,
          'post',
        )
        .mockResolvedValue({ data: body });
      return service.refineCv(request);
    };

    it.each([
      [
        'the documented { data: { cv, refinedScope } } envelope',
        {
          statusCode: 200,
          success: true,
          message: 'ok',
          data: { cv, refinedScope: 'summary' },
        },
      ],
      ['{ cv }', { cv }],
      ['{ data: cv }', { data: cv }],
      ['a bare CV document', cv],
    ])('accepts %s', async (_name, body) => {
      await expect(refineWith(body)).resolves.toEqual(cv);
    });

    it('reports an unusable response as 502 with the remote message', async () => {
      await expect(
        refineWith({ message: 'Nothing refined', data: { other: 1 } }),
      ).rejects.toMatchObject({ status: 502 });
    });
  });

  describe('service-to-service auth', () => {
    const headersOf = (service: AiService) =>
      (
        service as unknown as {
          http: { defaults: { headers: Record<string, unknown> } };
        }
      ).http.defaults.headers;

    it('sends X-Internal-Key when AI_SERVICE_API_KEY is configured', () => {
      jest.isolateModules(() => {
        process.env.AI_SERVICE_API_KEY = 'shared-secret';
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { AiService: Fresh } = require('./ai.service');
        expect(headersOf(new Fresh())['X-Internal-Key']).toBe('shared-secret');
      });
      delete process.env.AI_SERVICE_API_KEY;
    });

    it('omits the header when no key is configured', () => {
      jest.isolateModules(() => {
        delete process.env.AI_SERVICE_API_KEY;
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { AiService: Fresh } = require('./ai.service');
        expect(headersOf(new Fresh())['X-Internal-Key']).toBeUndefined();
      });
    });
  });
});
