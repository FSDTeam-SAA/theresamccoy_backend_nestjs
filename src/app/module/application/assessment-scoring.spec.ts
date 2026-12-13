import { BadRequestException } from '@nestjs/common';
import { Types } from 'mongoose';
import {
  collectScorable,
  combineScores,
  gradeKeyed,
  percentileRank,
  toCandidateForm,
  validateAssessmentForm,
} from './assessment-scoring';
import { QuestionType } from './entities/application-form.entity';

const id = () => new Types.ObjectId();

const options = [
  { label: 'Contra-equity', value: 'contra' },
  { label: 'Expense', value: 'expense' },
];

function form() {
  const keyed = {
    _id: id(),
    title: "Owner's Draw is…",
    type: QuestionType.RADIO,
    options,
    correctOption: 'contra',
    points: 2,
  };
  const unkeyed = {
    _id: id(),
    title: 'Which formula totals B2:B50?',
    type: QuestionType.SELECT,
    options: [
      { label: '=SUM(B2:B50)', value: 'sum' },
      { label: '=COUNT(B2:B50)', value: 'count' },
    ],
  };
  const skipped = {
    _id: id(),
    title: 'Skipped question',
    type: QuestionType.RADIO,
    options,
    correctOption: 'expense',
  };
  const caseStudy = {
    _id: id(),
    title: 'Reconcile this account',
    description: 'Bank shows $1,000; books show $880.',
    type: QuestionType.CASE_STUDY,
    rubric: [
      { criterion: 'Finds the difference', maxPoints: 4 },
      { criterion: 'Explains timing', maxPoints: 2 },
    ],
  };
  const text = { _id: id(), title: 'Your name', type: QuestionType.TEXT };
  return {
    keyed,
    unkeyed,
    skipped,
    caseStudy,
    sections: [
      { questions: [keyed, unkeyed, skipped, caseStudy, text] },
    ] as never,
  };
}

describe('collectScorable', () => {
  it('pairs choice and rubric questions with the answers, ignoring free text', () => {
    const f = form();
    const { choice, rubric } = collectScorable(f, [
      { questionId: f.keyed._id, value: 'expense', subAnswers: [] },
      { questionId: f.unkeyed._id, value: 'sum', subAnswers: [] },
      {
        questionId: f.caseStudy._id,
        value: 'The $120 is outstanding cheques.',
        subAnswers: [],
      },
    ] as never);

    expect(choice).toEqual([
      expect.objectContaining({
        selected: 'Expense',
        correct: 'Contra-equity',
        points: 2,
      }),
      expect.objectContaining({
        selected: '=SUM(B2:B50)',
        correct: null,
        points: 1,
      }),
      expect.objectContaining({ selected: null, correct: 'Expense' }),
    ]);
    expect(rubric).toEqual([
      expect.objectContaining({
        answer: 'The $120 is outstanding cheques.',
        maxPoints: 6,
        context: 'Bank shows $1,000; books show $880.',
      }),
    ]);
  });
});

describe('combineScores', () => {
  it('weights by points and counts unanswered questions as zero', () => {
    const f = form();
    const { choice, rubric } = collectScorable(f, [
      { questionId: f.keyed._id, value: 'contra', subAnswers: [] },
      { questionId: f.unkeyed._id, value: 'sum', subAnswers: [] },
      { questionId: f.caseStudy._id, value: 'answer', subAnswers: [] },
    ] as never);
    const keyed = gradeKeyed(choice);
    expect(keyed).toEqual([
      expect.objectContaining({ isCorrect: true, points: 2 }),
    ]);

    const result = combineScores(
      choice,
      [...keyed, { id: choice[1].id, isCorrect: true, points: 1 }],
      rubric,
      [{ id: rubric[0].id, awarded: 3, max: 6 }],
    );

    // keyed 2/2 + unkeyed 1/1 + skipped 0/1 + rubric 3/6 = 6/10
    expect(result).toMatchObject({
      overallScore: 60,
      earnedPoints: 6,
      possiblePoints: 10,
      correctAnswers: 2,
      pending: 0,
    });
  });

  it('leaves out (and reports) answered questions the AI could not mark', () => {
    const f = form();
    const { choice, rubric } = collectScorable(f, [
      { questionId: f.keyed._id, value: 'contra', subAnswers: [] },
      { questionId: f.unkeyed._id, value: 'sum', subAnswers: [] },
      { questionId: f.caseStudy._id, value: 'answer', subAnswers: [] },
    ] as never);

    const result = combineScores(choice, gradeKeyed(choice), rubric, []);

    // keyed 2/2 + skipped 0/1 → 66.67; unkeyed and case study pending.
    expect(result.overallScore).toBe(66.67);
    expect(result.pending).toBe(2);
  });

  it('clamps rubric awards to the question maximum', () => {
    const f = form();
    const { choice, rubric } = collectScorable(f, [
      { questionId: f.caseStudy._id, value: 'answer', subAnswers: [] },
    ] as never);
    const result = combineScores(choice, [], rubric, [
      { id: rubric[0].id, awarded: 99, max: 6 },
    ]);
    expect(result.earnedPoints).toBe(6);
  });
});

describe('percentileRank', () => {
  it('is the share of peers beaten, ties counting half', () => {
    expect(percentileRank(80, [50, 60, 80, 90])).toBe(63);
    expect(percentileRank(100, [10, 20])).toBe(100);
    expect(percentileRank(50, [])).toBeNull();
  });
});

describe('validateAssessmentForm', () => {
  it('rejects an answer key that is not an option', () => {
    expect(() =>
      validateAssessmentForm({
        sections: [
          {
            questions: [
              {
                title: 'Q',
                type: QuestionType.RADIO,
                options,
                correctOption: 'nope',
              },
            ],
          },
        ],
      }),
    ).toThrow(BadRequestException);
  });

  it('requires a rubric on case-study and practical questions', () => {
    expect(() =>
      validateAssessmentForm({
        sections: [
          {
            questions: [
              { title: 'Q', type: QuestionType.PRACTICAL, rubric: [] },
            ],
          },
        ],
      }),
    ).toThrow(/rubric criterion/);
  });

  it('accepts keys given by label or value', () => {
    expect(() =>
      validateAssessmentForm({
        sections: [
          {
            questions: [
              {
                title: 'Q',
                type: QuestionType.RADIO,
                options,
                correctOption: 'Expense',
              },
            ],
          },
        ],
      }),
    ).not.toThrow();
  });
});

describe('toCandidateForm', () => {
  it('removes answer keys from questions and sub-questions', () => {
    const candidate = toCandidateForm({
      title: 'T',
      sections: [
        {
          questions: [
            {
              title: 'Q',
              correctOption: 'contra',
              rubric: [{ criterion: 'c', maxPoints: 1 }],
              subQuestions: [{ question: 's', correctOption: 'x' }],
            },
          ],
        },
      ],
    });
    const question = (
      candidate.sections as { questions: Record<string, unknown>[] }[]
    )[0].questions[0];
    expect(question).not.toHaveProperty('correctOption');
    expect(question.rubric).toEqual([{ criterion: 'c', maxPoints: 1 }]);
    expect((question.subQuestions as object[])[0]).not.toHaveProperty(
      'correctOption',
    );
  });
});
