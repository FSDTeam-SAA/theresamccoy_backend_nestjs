import { ConflictException } from '@nestjs/common';
import { Types } from 'mongoose';
import {
  ApplicationSubmissionService,
  DEADLINE_GRACE_MS,
  toCandidateResult,
} from './application-submission.service';
import { QuestionType } from './entities/application-form.entity';
import { SubmissionStatus } from './entities/application-submission.entity';

const userId = new Types.ObjectId().toString();
const formId = new Types.ObjectId().toString();
const keyedId = new Types.ObjectId();
const caseId = new Types.ObjectId();

const form = {
  _id: formId,
  title: 'Core skills',
  version: 1,
  durationMinutes: 30,
  timed: true,
  benchmarkScore: 70,
  sections: [
    {
      questions: [
        {
          _id: keyedId,
          title: "Owner's Draw is…",
          type: QuestionType.RADIO,
          options: [
            { label: 'Contra-equity', value: 'contra' },
            { label: 'Expense', value: 'expense' },
          ],
          correctOption: 'contra',
          points: 1,
          required: false,
          subQuestions: [],
        },
        {
          _id: caseId,
          title: 'Reconcile',
          type: QuestionType.CASE_STUDY,
          rubric: [{ criterion: 'Finds the difference', maxPoints: 4 }],
          required: false,
          subQuestions: [],
        },
      ],
    },
  ],
};

const settingsValues: Record<string, number> = {
  assessmentMaxAttempts: 2,
  assessmentRetakeCooldownDays: 7,
  assessmentIntegrityFlagThreshold: 3,
};

/** A chainable stand-in for mongoose queries. */
const query = <T>(value: T) => {
  const q = {
    select: () => q,
    sort: () => q,
    limit: () => q,
    lean: () => Promise.resolve(value),
    then: (resolve: (v: T) => unknown) => Promise.resolve(value).then(resolve),
  };
  return q;
};

function doc(fields: Record<string, unknown>) {
  const d: Record<string, unknown> = {
    _id: new Types.ObjectId(),
    userId: new Types.ObjectId(userId),
    formId: new Types.ObjectId(formId),
    formVersion: 1,
    answers: [],
    integrityEvents: [],
    status: SubmissionStatus.DRAFT,
    ...fields,
  };
  d.save = jest.fn(() => Promise.resolve(d));
  d.toObject = () => ({ ...d });
  return d;
}

function setup({
  submitted = [] as Record<string, unknown>[],
  draft = null as Record<string, unknown> | null,
  ai = {} as Record<string, jest.Mock>,
} = {}) {
  const submissionModel = {
    findOne: jest.fn(() => Promise.resolve(draft)),
    find: jest.fn(() => query(submitted)),
    countDocuments: jest.fn(() => Promise.resolve(submitted.length)),
    findOneAndUpdate: jest.fn(
      (_f: unknown, update: { $setOnInsert: Record<string, unknown> }) =>
        Promise.resolve(doc(update.$setOnInsert)),
    ),
    updateOne: jest.fn((filter: unknown, update: unknown) =>
      Promise.resolve({ filter, update }),
    ),
  };
  const formModel = { findById: jest.fn(() => query(form)) };
  const bookkeeperModel = {
    findOne: jest.fn(() => query(null)),
    updateOne: jest.fn(),
  };
  const forms = { getPublishedForm: jest.fn(() => Promise.resolve(form)) };
  const aiService = {
    evaluateAssessment: jest.fn(),
    scoreRubric: jest.fn(),
    ...ai,
  };
  const events = { emit: jest.fn() };
  const settings = {
    get: jest.fn((key: string) => Promise.resolve(settingsValues[key])),
  };
  const service = new ApplicationSubmissionService(
    forms as never,
    submissionModel as never,
    formModel as never,
    bookkeeperModel as never,
    aiService as never,
    events as never,
    settings as never,
  );
  return { service, submissionModel, aiService, events };
}

describe('starting an attempt', () => {
  it('sets the start time and, for timed forms, the deadline on the server', async () => {
    const { service, submissionModel } = setup();
    const before = Date.now();

    const started = await service.start(userId, formId);

    const insert =
      submissionModel.findOneAndUpdate.mock.calls[0][1].$setOnInsert;
    expect(insert.attempt).toBe(1);
    expect((insert.startedAt as Date).getTime()).toBeGreaterThanOrEqual(before);
    expect(
      (insert.deadlineAt as Date).getTime() -
        (insert.startedAt as Date).getTime(),
    ).toBe(30 * 60_000);
    expect(started).toHaveProperty('serverNow');
  });

  it('refuses a retake after an approved attempt', async () => {
    const { service } = setup({
      submitted: [
        { status: SubmissionStatus.APPROVED, submittedAt: new Date(0) },
      ],
    });
    await expect(service.start(userId, formId)).rejects.toThrow(
      /already passed/,
    );
  });

  it('refuses once the attempts are used up', async () => {
    const { service } = setup({
      submitted: [
        { status: SubmissionStatus.REJECTED, submittedAt: new Date(0) },
        { status: SubmissionStatus.REJECTED, submittedAt: new Date(0) },
      ],
    });
    await expect(service.start(userId, formId)).rejects.toThrow(
      /No attempts left/,
    );
  });

  it('refuses a retake during the waiting period', async () => {
    const { service } = setup({
      submitted: [
        { status: SubmissionStatus.REJECTED, submittedAt: new Date() },
      ],
    });
    await expect(service.start(userId, formId)).rejects.toThrow(
      /retake this assessment from/,
    );
  });

  it('resumes an open attempt without checking the retake rules', async () => {
    const draft = doc({ startedAt: new Date() });
    const { service, submissionModel } = setup({
      draft,
      submitted: [
        { status: SubmissionStatus.APPROVED, submittedAt: new Date() },
      ],
    });
    await expect(service.start(userId, formId)).resolves.toMatchObject({
      _id: draft._id,
    });
    expect(submissionModel.findOneAndUpdate).not.toHaveBeenCalled();
  });
});

describe('saving answers', () => {
  const dto = {
    formId,
    answers: [],
    candidateName: 'A',
    positionName: 'B',
    date: new Date(),
    time: 1,
  };

  it('rejects saves after the time limit (plus grace)', async () => {
    const draft = doc({
      deadlineAt: new Date(Date.now() - DEADLINE_GRACE_MS - 1000),
    });
    const { service } = setup({ draft });
    await expect(
      service.createOrUpdate(userId, dto as never),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('accepts saves within the grace period', async () => {
    const draft = doc({ deadlineAt: new Date(Date.now() - 1000) });
    const { service } = setup({ draft });
    await expect(
      service.createOrUpdate(userId, dto as never),
    ).resolves.toBeDefined();
    expect(draft.save).toHaveBeenCalled();
  });
});

describe('integrity events', () => {
  it('clamps client times to the attempt window and flags at the threshold', async () => {
    const startedAt = new Date(Date.now() - 60_000);
    const draft = doc({
      startedAt,
      integrityEvents: [{ type: 'paste', at: startedAt }],
    });
    const { service, submissionModel } = setup({ draft });

    const result = await service.recordIntegrity(userId, String(draft._id), [
      { type: 'tab_hidden', at: '2000-01-01T00:00:00.000Z' },
      { type: 'copy' },
    ]);

    expect(result).toEqual({ recorded: 2, flagged: true });
    const update = submissionModel.updateOne.mock.calls[0][1] as {
      $push: { integrityEvents: { $each: { at: Date }[] } };
      $set: { integrityFlagged: boolean };
    };
    for (const event of update.$push.integrityEvents.$each)
      expect(event.at.getTime()).toBeGreaterThanOrEqual(startedAt.getTime());
    expect(update.$set.integrityFlagged).toBe(true);
  });
});

describe('scoring on submit', () => {
  const answers = [
    { questionId: keyedId, value: 'contra', subAnswers: [] },
    {
      questionId: caseId,
      value: 'The difference is $120 of cheques.',
      subAnswers: [],
    },
  ];

  it('combines code-keyed and AI rubric marks', async () => {
    const draft = doc({ answers, startedAt: new Date() });
    const { service, aiService } = setup({ draft });
    aiService.evaluateAssessment.mockResolvedValue({
      scores: { overall_score: 100, skill_areas: {} },
      question_results: [{ is_correct: true }],
    });
    aiService.scoreRubric.mockResolvedValue({
      results: [
        {
          question_id: String(caseId),
          total_awarded: 2,
          total_max: 4,
          criteria: [],
          feedback: '',
        },
      ],
    });

    const saved = (await service.submit(
      userId,
      String(draft._id),
    )) as unknown as Record<string, unknown>;

    // keyed 1/1 + rubric 2/4 = 3/5
    expect(saved.score).toBe(60);
    expect(saved.scoringStatus).toBe('scored');
    expect(saved.status).toBe(SubmissionStatus.SUBMITTED);
    // The author's key is passed to the AI so it can't be overridden.
    expect(
      aiService.evaluateAssessment.mock.calls[0][0].question_answer[0],
    ).toMatchObject({
      selected_option: 'Contra-equity',
      correct_option: 'Contra-equity',
    });
  });

  it('still submits with a pending score when the AI is down', async () => {
    const draft = doc({ answers, startedAt: new Date() });
    const { service, aiService, events } = setup({ draft });
    aiService.evaluateAssessment.mockRejectedValue(new Error('down'));
    aiService.scoreRubric.mockRejectedValue(new Error('down'));

    const saved = (await service.submit(
      userId,
      String(draft._id),
    )) as unknown as Record<string, unknown>;

    expect(saved.status).toBe(SubmissionStatus.SUBMITTED);
    expect(saved.scoringStatus).toBe('pending');
    // Keyed question still scored in code.
    expect(saved.score).toBe(100);
    expect(events.emit).toHaveBeenCalledWith(
      'assessment.scored',
      expect.anything(),
    );
  });
});

describe('submit response and the deadline', () => {
  const answers = [{ questionId: keyedId, value: 'contra', subAnswers: [] }];

  it('returns the candidate view: no answer key, no integrity events', async () => {
    const draft = doc({
      answers,
      startedAt: new Date(),
      integrityEvents: [{ type: 'paste', at: new Date() }],
    });
    const { service, aiService } = setup({ draft });
    aiService.evaluateAssessment.mockResolvedValue({
      scores: { overall_score: 100, skill_areas: {} },
      question_results: [{ is_correct: true, correct_option: 'Contra-equity' }],
      skill_gaps: ['x'],
    });
    aiService.scoreRubric.mockResolvedValue({ results: [] });

    const saved = (await service.submit(
      userId,
      String(draft._id),
    )) as unknown as Record<string, unknown>;

    expect(saved.calculationResult).not.toHaveProperty('question_results');
    expect(saved.calculationResult).not.toHaveProperty('ai_errors');
    expect(saved.calculationResult).toMatchObject({ skill_gaps: ['x'] });
    expect(saved.integrityEvents).toBeUndefined();
  });

  it('accepts a submit right at the deadline even with required answers missing', async () => {
    const requiredForm = {
      ...form,
      sections: [
        {
          questions: [{ ...form.sections[0].questions[0], required: true }],
        },
      ],
    };
    const draft = doc({
      answers: [],
      deadlineAt: new Date(Date.now() - 1000),
    });
    const { service } = setup({ draft });
    (
      service as unknown as { forms: { getPublishedForm: jest.Mock } }
    ).forms.getPublishedForm.mockResolvedValue(requiredForm);

    await expect(
      service.submit(userId, String(draft._id)),
    ).resolves.toBeDefined();
  });

  it('still enforces required answers before the deadline', async () => {
    const requiredForm = {
      ...form,
      sections: [
        { questions: [{ ...form.sections[0].questions[0], required: true }] },
      ],
    };
    const draft = doc({
      answers: [],
      deadlineAt: new Date(Date.now() + 600_000),
    });
    const { service } = setup({ draft });
    (
      service as unknown as { forms: { getPublishedForm: jest.Mock } }
    ).forms.getPublishedForm.mockResolvedValue(requiredForm);

    await expect(service.submit(userId, String(draft._id))).rejects.toThrow(
      'Required answer missing',
    );
  });
});

describe('toCandidateResult', () => {
  it('drops per-question correct options', () => {
    const result = toCandidateResult({
      scores: { overall_score: 60 },
      question_results: [{ correct_option: 'Contra-equity' }],
      skill_gaps: ['Chart of accounts'],
      rubric_results: [{ feedback: 'Good' }],
    });
    expect(result).not.toHaveProperty('question_results');
    expect(result).toMatchObject({ skill_gaps: ['Chart of accounts'] });
  });
});
