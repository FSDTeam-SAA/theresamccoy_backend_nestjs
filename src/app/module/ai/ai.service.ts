import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import axios, { AxiosInstance } from 'axios';
import config from '../../config';
import {
  AiBookkeeperProfilePayload,
  AiCvDocument,
  AiEvaluateAssessmentRequest,
  AiEvaluateAssessmentResponse,
  AiMatchRankRequest,
  AiMatchRankResponse,
  AiRefineCvRequest,
  AiRubricScoreRequest,
  AiRubricScoreResponse,
} from './ai.types';

@Injectable()
export class AiService {
  private readonly logger = new Logger(AiService.name);
  private readonly http: AxiosInstance;

  constructor() {
    this.http = axios.create({
      baseURL: config.ai.baseUrl,
      timeout: config.ai.timeoutMs,
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        ...(config.ai.apiKey ? { 'X-Internal-Key': config.ai.apiKey } : {}),
      },
    });
  }

  /**
   * Call the external AI service to evaluate a bookkeeper assessment submission.
   */
  async evaluateAssessment(
    payload: AiEvaluateAssessmentRequest,
  ): Promise<AiEvaluateAssessmentResponse> {
    this.logger.log(
      `Evaluating assessment for candidate ${payload.candidate_id} (${payload.question_answer.length} questions)`,
    );
    const { data } = await this.http.post<
      AiEvaluateAssessmentResponse | { data?: AiEvaluateAssessmentResponse }
    >('/api/v1/assessment/evaluate', payload);

    return this.unwrap<AiEvaluateAssessmentResponse>(data, 'scores');
  }

  /**
   * Rerank pre-filtered bookkeepers for one business (ADR-0003).
   */
  async rankMatches(payload: AiMatchRankRequest): Promise<AiMatchRankResponse> {
    this.logger.log(
      `Ranking ${payload.candidates.length} candidates for business ${payload.business.business_id}`,
    );
    const { data } = await this.http.post<
      AiMatchRankResponse | { data?: AiMatchRankResponse }
    >('/api/v1/match/rank', payload);
    return this.unwrap<AiMatchRankResponse>(data, 'results');
  }

  /**
   * Mark case-study / practical answers against their rubrics.
   */
  async scoreRubric(
    payload: AiRubricScoreRequest,
  ): Promise<AiRubricScoreResponse> {
    this.logger.log(
      `Rubric-scoring ${payload.questions.length} answers for candidate ${payload.candidate_id}`,
    );
    const { data } = await this.http.post<
      AiRubricScoreResponse | { data?: AiRubricScoreResponse }
    >('/api/v1/assessment/rubric-score', payload);
    return this.unwrap<AiRubricScoreResponse>(data, 'results');
  }

  /**
   * Call the external AI service to generate a structured CV from a bookkeeper profile.
   */
  async generateCv(payload: AiBookkeeperProfilePayload): Promise<AiCvDocument> {
    this.logger.log(`Generating AI CV for bookkeeper ${payload._id}`);
    const { data } = await this.http.post<
      AiCvDocument | { data?: AiCvDocument }
    >('/api/v1/cv/generate', payload);

    return this.unwrap<AiCvDocument>(data, 'headline');
  }

  /**
   * Call the external AI service to refine a specific section (or full CV).
   */
  async refineCv(payload: AiRefineCvRequest): Promise<AiCvDocument> {
    this.logger.log(
      `Refining AI CV (${payload.scope}) for bookkeeper ${payload.profile._id}`,
    );
    // The AI service answers { data: { cv, refinedScope } } (see its OpenAPI
    // `CVRefineResult`); older/other shapes are tolerated: { cv }, { data: cv }
    // and a bare CV document.
    const { data } = await this.http.post<
      | AiCvDocument
      | { cv?: AiCvDocument; data?: AiCvDocument | { cv?: AiCvDocument } }
    >('/api/v1/cv/refine', payload);

    const refined = this.findRefinedCv(data);
    if (refined) return refined;
    throw this.badGateway(data);
  }

  /** 502 carrying the AI service's own message, so clients can show the reason. */
  private badGateway(body: unknown) {
    const message =
      typeof body === 'object' && body !== null && 'message' in body
        ? (body as { message?: unknown }).message
        : undefined;
    return new HttpException(
      typeof message === 'string' && message
        ? message
        : 'AI service returned an unexpected response',
      HttpStatus.BAD_GATEWAY,
    );
  }

  private findRefinedCv(body: unknown): AiCvDocument | undefined {
    const isCv = (value: unknown): value is AiCvDocument =>
      typeof value === 'object' && value !== null && 'headline' in value;
    const record = (value: unknown) =>
      typeof value === 'object' && value !== null
        ? (value as Record<string, unknown>)
        : undefined;
    const top = record(body);
    const inner = record(top?.data);
    for (const candidate of [top?.cv, inner?.cv, top?.data, top]) {
      if (isCv(candidate)) return candidate;
    }
    return undefined;
  }

  private unwrap<T extends object>(
    body: T | { data?: T; success?: boolean; message?: string },
    expectedKey: keyof T,
  ): T {
    if (body && typeof body === 'object' && expectedKey in body) {
      return body as T;
    }
    if (
      body &&
      typeof body === 'object' &&
      'data' in body &&
      body.data &&
      typeof body.data === 'object' &&
      expectedKey in body.data
    ) {
      return body.data;
    }
    throw this.badGateway(body);
  }
}
