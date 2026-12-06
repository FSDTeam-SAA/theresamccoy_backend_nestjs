import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import axios, { AxiosInstance } from 'axios';
import config from '../../config';
import {
  AiBookkeeperProfilePayload,
  AiCvDocument,
  AiEvaluateAssessmentRequest,
  AiEvaluateAssessmentResponse,
  AiRefineCvRequest,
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
    const { data } = await this.http.post<
      AiCvDocument | { data?: AiCvDocument; cv?: AiCvDocument }
    >('/api/v1/cv/refine', payload);

    if (
      data &&
      typeof data === 'object' &&
      'cv' in data &&
      data.cv &&
      typeof data.cv === 'object'
    ) {
      return data.cv;
    }

    return this.unwrap<AiCvDocument>(data, 'headline');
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
    const remoteMessage =
      body && typeof body === 'object' && 'message' in body && body.message
        ? String(body.message)
        : 'AI service returned an unexpected response';
    throw new HttpException(remoteMessage, HttpStatus.BAD_GATEWAY);
  }
}
