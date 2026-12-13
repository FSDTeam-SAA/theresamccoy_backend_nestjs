import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import AuthGuard from 'src/app/middlewares/auth.guard';
import { ApplicationFormService } from './application-form.service';
import { ApplicationSubmissionService } from './application-submission.service';
import { CreateSubmissionDto } from './dto/user/create-submission.dto';
import {
  RecordIntegrityDto,
  StartAssessmentDto,
} from './dto/user/assessment-attempt.dto';
import { toCandidateForm } from './assessment-scoring';

@ApiTags('Application')
@ApiBearerAuth('access-token')
@UseGuards(AuthGuard('bookkeeper'))
@Controller('applications')
export class ApplicationController {
  constructor(
    private readonly formService: ApplicationFormService,

    private readonly submissionService: ApplicationSubmissionService,
  ) {}

  /**
   * List all published assessment forms with my submission status
   */
  @Get('forms')
  @ApiOperation({
    summary: 'List published assessment forms with my submission status',
  })
  async listForms(@Req() req: Request) {
    const data = await this.submissionService.listPublishedFormsForUser(
      req.user!.id,
    );
    return {
      success: true,
      message: 'Published application forms retrieved successfully',
      data,
    };
  }

  /**
   * User form open করবে
   */
  @Get('forms/published')
  @ApiOperation({ summary: 'Available published application forms' })
  async publishedForms(@Req() req: Request) {
    return { data: await this.formService.publishedForms(req.user!.id) };
  }

  @Get('form/:formId')
  @ApiOperation({
    summary: 'Get published application form',
  })
  async getForm(@Req() req: Request, @Param('formId') formId: string) {
    const form = await this.formService.getPublishedForm(formId, req.user!.id);

    return {
      success: true,
      message: 'Application form retrieved successfully',
      // Answer keys stay on the server.
      data: toCandidateForm(form),
    };
  }

  /**
   * Starts or resumes an attempt; the server sets the start time and, for
   * timed forms, the deadline.
   */
  @Post('start')
  @ApiOperation({
    summary: 'Start (or resume) an assessment attempt; starts the timer',
  })
  @HttpCode(HttpStatus.OK)
  async start(@Req() req: Request, @Body() dto: StartAssessmentDto) {
    const data = await this.submissionService.start(req.user!.id, dto.formId);
    return { success: true, message: 'Assessment started', data };
  }

  @Post(':submissionId/integrity')
  @ApiOperation({
    summary:
      'Record browser integrity events (tab hidden, paste, full-screen exit…) for my running attempt',
  })
  @HttpCode(HttpStatus.OK)
  async integrity(
    @Req() req: Request,
    @Param('submissionId') submissionId: string,
    @Body() dto: RecordIntegrityDto,
  ) {
    const data = await this.submissionService.recordIntegrity(
      req.user!.id,
      submissionId,
      dto.events,
    );
    return { success: true, message: 'Integrity events recorded', data };
  }

  /**
   * Save draft / autosave
   */
  @Post('save')
  @ApiOperation({
    summary: 'Save application form answers as draft',
  })
  @HttpCode(HttpStatus.OK)
  async save(
    @Req() req: Request,
    @Body()
    dto: CreateSubmissionDto,
  ) {
    const data = await this.submissionService.createOrUpdate(req.user!.id, dto);

    return {
      success: true,
      message: 'Application saved successfully',
      data,
    };
  }

  /**
   * User নিজের saved application দেখবে
   */
  @Get('my/:formId')
  async myApplication(
    @Req() req: Request,

    @Param('formId')
    formId: string,
  ) {
    const data = await this.submissionService.findMySubmission(
      req.user!.id,
      formId,
    );

    return {
      success: true,
      message: 'Application retrieved successfully',
      data,
    };
  }

  /**
   * Final submission
   */
  @Patch(':submissionId/submit')
  async submit(
    @Req() req: Request,

    @Param('submissionId')
    submissionId: string,
  ) {
    const data = await this.submissionService.submit(
      req.user!.id,
      submissionId,
    );

    return {
      success: true,
      message: 'Application submitted successfully',
      data,
    };
  }
}
