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
    const data = await this.formService.getPublishedForm(formId, req.user!.id);

    return {
      success: true,
      message: 'Application form retrieved successfully',
      data,
    };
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
