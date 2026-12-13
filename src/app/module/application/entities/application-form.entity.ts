import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';

export type ApplicationFormDocument = HydratedDocument<ApplicationForm>;

export enum QuestionType {
  TEXT = 'text',
  TEXTAREA = 'textarea',
  NUMBER = 'number',
  SELECT = 'select',
  RADIO = 'radio',
  CHECKBOX = 'checkbox',
  SUB_QUESTION = 'sub_question',
  TABLE = 'table',
  /** Long written answer to a scenario, marked against a rubric. */
  CASE_STUDY = 'case_study',
  /** Hands-on task answered in writing, marked against a rubric. */
  PRACTICAL = 'practical',
}

/** Types marked against an author rubric (AI-assisted, admin can override). */
export const RUBRIC_TYPES: readonly QuestionType[] = [
  QuestionType.CASE_STUDY,
  QuestionType.PRACTICAL,
];

export enum FormStatus {
  DRAFT = 'draft',
  PUBLISHED = 'published',
  INACTIVE = 'inactive',
}

/**
 * =========================================
 * Options
 * =========================================
 */

@Schema({ _id: true })
export class QuestionOption {
  @Prop({ required: true })
  label!: string;

  @Prop({ required: true })
  value!: string;
}

export const QuestionOptionSchema =
  SchemaFactory.createForClass(QuestionOption);

/**
 * =========================================
 * Sub Question
 * =========================================
 *
 * Important:
 * _id false দিবে না।
 *
 * কারণ user subQuestionId ধরে answer পাঠাতে পারে।
 */

@Schema({ _id: true })
export class SubQuestion {
  @Prop({ required: true })
  label!: string;
  // a, b, c

  @Prop({ required: true })
  question!: string;

  @Prop({
    type: String,
    enum: [
      QuestionType.TEXT,
      QuestionType.TEXTAREA,
      QuestionType.NUMBER,
      QuestionType.SELECT,
      QuestionType.RADIO,
      QuestionType.CHECKBOX,
    ],
    default: QuestionType.TEXT,
  })
  type!: QuestionType;

  @Prop({ default: false })
  required!: boolean;

  @Prop({
    type: [QuestionOptionSchema],
    default: [],
  })
  options!: QuestionOption[];

  /** Answer key: the `value` of the correct option. Never sent to candidates. */
  @Prop({ type: String, default: null })
  correctOption?: string | null;
}

export const SubQuestionSchema = SchemaFactory.createForClass(SubQuestion);

/**
 * =========================================
 * Rubric criterion (case study / practical)
 * =========================================
 */

@Schema({ _id: false })
export class RubricCriterion {
  @Prop({ required: true, maxlength: 300 })
  criterion!: string;

  @Prop({ required: true, min: 1, max: 100 })
  maxPoints!: number;
}

export const RubricCriterionSchema =
  SchemaFactory.createForClass(RubricCriterion);

/**
 * =========================================
 * Table Column
 * =========================================
 */

@Schema({ _id: true })
export class TableColumn {
  @Prop({ required: true })
  key!: string;

  @Prop({ required: true })
  label!: string;

  @Prop({
    enum: ['text', 'number', 'currency', 'select', 'checkbox', 'readonly'],
    default: 'text',
  })
  inputType!: string;

  @Prop({ default: false })
  required!: boolean;

  @Prop({
    type: [String],
    default: [],
  })
  options!: string[];
}

export const TableColumnSchema = SchemaFactory.createForClass(TableColumn);

/**
 * =========================================
 * Table Cell
 * =========================================
 *
 * এখানে value হলো Admin দেওয়া initial/static value।
 *
 * User answer এখানে save হবে না।
 */

@Schema({ _id: false })
export class TableCell {
  @Prop({ required: true })
  key!: string;

  @Prop({
    type: Object,
    default: null,
  })
  value!: unknown;
}

export const TableCellSchema = SchemaFactory.createForClass(TableCell);

/**
 * =========================================
 * Table Row
 * =========================================
 */

@Schema({ _id: true })
export class TableRow {
  @Prop({ default: '' })
  label!: string;

  @Prop({
    type: [TableCellSchema],
    default: [],
  })
  cells!: TableCell[];
}

export const TableRowSchema = SchemaFactory.createForClass(TableRow);

/**
 * =========================================
 * Calculated Result
 * =========================================
 */

@Schema({ _id: true })
export class TableResult {
  @Prop({ required: true })
  key!: string;

  @Prop({ required: true })
  label!: string;

  @Prop({ default: '' })
  formula!: string;

  @Prop({ default: '' })
  suffix!: string;

  @Prop({ default: '' })
  prefix!: string;
}

export const TableResultSchema = SchemaFactory.createForClass(TableResult);

/**
 * =========================================
 * Question
 * =========================================
 *
 * Important:
 * প্রত্যেক question-এর MongoDB _id থাকবে।
 */

@Schema({ _id: true })
export class Question {
  @Prop({ required: true })
  number!: string;
  // 1A, 1B, 2A etc

  @Prop({ required: true })
  title!: string;

  @Prop({ default: '' })
  description!: string;

  @Prop({
    type: String,
    enum: QuestionType,
    required: true,
  })
  type!: QuestionType;

  @Prop({ default: false })
  required!: boolean;

  @Prop({ default: '' })
  placeholder!: string;

  /**
   * select/radio/checkbox এর জন্য
   */
  @Prop({
    type: [QuestionOptionSchema],
    default: [],
  })
  options!: QuestionOption[];

  /**
   * a,b,c question
   */
  @Prop({
    type: [SubQuestionSchema],
    default: [],
  })
  subQuestions!: SubQuestion[];

  /**
   * table
   */
  @Prop({
    type: [TableColumnSchema],
    default: [],
  })
  columns!: TableColumn[];

  @Prop({
    type: [TableRowSchema],
    default: [],
  })
  rows!: TableRow[];

  /**
   * subtotal / total
   */
  @Prop({
    type: [TableResultSchema],
    default: [],
  })
  results!: TableResult[];

  /** Answer key for select/radio: the `value` of the correct option. Never sent to candidates. */
  @Prop({ type: String, default: null })
  correctOption?: string | null;

  /** Weight of a keyed/choice question in the overall score. */
  @Prop({ default: 1, min: 0, max: 100 })
  points!: number;

  /** Marking criteria for case-study and practical questions. */
  @Prop({ type: [RubricCriterionSchema], default: [] })
  rubric!: RubricCriterion[];

  @Prop({ default: 0 })
  order!: number;
}

export const QuestionSchema = SchemaFactory.createForClass(Question);

/**
 * =========================================
 * Section
 * =========================================
 */

@Schema({ _id: true })
export class Section {
  @Prop({ required: true })
  sectionNumber!: number;

  @Prop({ required: true })
  title!: string;

  @Prop({ default: '' })
  description!: string;

  @Prop({
    type: [QuestionSchema],
    default: [],
  })
  questions!: Question[];

  @Prop({ default: 0 })
  order!: number;
}

export const SectionSchema = SchemaFactory.createForClass(Section);

/**
 * =========================================
 * Main Application Form
 * =========================================
 */

@Schema({
  timestamps: true,
  versionKey: false,
})
export class ApplicationForm {
  @Prop({ min: 1, max: 480, default: 45 }) durationMinutes!: number;
  /** When true, durationMinutes is enforced by the server from the attempt's start. */
  @Prop({ default: false }) timed!: boolean;
  /** Industry-standard score (0–100) the result is compared against. */
  @Prop({ min: 0, max: 100, default: 70 }) benchmarkScore!: number;
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'ApplicationForm' })
  prerequisiteFormId?: Types.ObjectId;
  @Prop({ required: true })
  title!: string;

  @Prop({ default: '' })
  description!: string;

  @Prop({
    type: String,
    enum: FormStatus,
    default: FormStatus.DRAFT,
    index: true,
  })
  status!: FormStatus;

  @Prop({
    type: [SectionSchema],
    default: [],
  })
  sections!: Section[];

  /**
   * Admin form structure modify করলে
   * increment করা যাবে।
   */
  @Prop({
    type: Number,
    default: 1,
  })
  version!: number;

  @Prop({ default: true })
  isActive!: boolean;
}

export const ApplicationFormSchema =
  SchemaFactory.createForClass(ApplicationForm);
