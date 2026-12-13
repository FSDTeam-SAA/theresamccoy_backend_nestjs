export interface SettingDefinition {
  key: string;
  label: string;
  description: string;
  type: 'number';
  default: number;
  min: number;
  max: number;
  unit?: string;
}

/**
 * Only keys listed here can be stored, and each is range-checked. Add a key
 * here only together with the code that reads it, so every setting is live.
 */
export const SETTING_DEFINITIONS = [
  {
    key: 'platformFeePercent',
    label: 'Platform fee',
    description:
      'Percentage of the project value the business pays when a contract is signed. Applies to contracts created from now on.',
    type: 'number',
    default: 10,
    min: 0,
    max: 50,
    unit: '%',
  },
  {
    key: 'quizPassThreshold',
    label: 'Quiz pass mark',
    description:
      'Minimum score a bookkeeper needs on a lesson quiz to complete the lesson.',
    type: 'number',
    default: 80,
    min: 1,
    max: 100,
    unit: '%',
  },
  {
    key: 'assessmentMaxAttempts',
    label: 'Assessment attempts',
    description:
      'How many times a bookkeeper may take the same assessment (first try included). An approved attempt ends retakes.',
    type: 'number',
    default: 3,
    min: 1,
    max: 10,
  },
  {
    key: 'assessmentRetakeCooldownDays',
    label: 'Retake waiting period',
    description:
      'Days a bookkeeper must wait after submitting an assessment before retaking it.',
    type: 'number',
    default: 7,
    min: 0,
    max: 90,
    unit: 'days',
  },
  {
    key: 'assessmentIntegrityFlagThreshold',
    label: 'Integrity flag threshold',
    description:
      'Number of integrity events (leaving the tab, pasting, exiting full screen…) that flags an attempt for admin attention.',
    type: 'number',
    default: 5,
    min: 1,
    max: 100,
  },
  {
    key: 'mentoringMaxUpcoming',
    label: 'Mentoring: upcoming sessions per bookkeeper',
    description:
      'How many future mentoring sessions one bookkeeper may hold at the same time.',
    type: 'number',
    default: 3,
    min: 1,
    max: 20,
  },
  {
    key: 'mentoringCancelHours',
    label: 'Mentoring: cancellation notice',
    description:
      'A bookkeeper can cancel a mentoring session until this many hours before it starts.',
    type: 'number',
    default: 24,
    min: 0,
    max: 168,
    unit: 'hours',
  },
] as const satisfies readonly SettingDefinition[];

export type SettingKey = (typeof SETTING_DEFINITIONS)[number]['key'];
