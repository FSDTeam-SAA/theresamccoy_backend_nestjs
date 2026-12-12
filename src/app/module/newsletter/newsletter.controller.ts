import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { IsEmail, MaxLength } from 'class-validator';
import AuthGuard from '../../middlewares/auth.guard';
import { RecaptchaProtected } from '../../middlewares/recaptcha.guard';
import { NewsletterService } from './newsletter.service';

class SubscribeDto {
  @IsEmail() @MaxLength(254) email!: string;
}

@ApiTags('Newsletter')
@Controller('newsletter')
export class NewsletterController {
  constructor(private readonly service: NewsletterService) {}

  @Post('subscribe')
  @HttpCode(200)
  @RecaptchaProtected('newsletter')
  @ApiOperation({
    summary: 'Start a double opt-in subscription (always answers ok)',
  })
  async subscribe(@Body() dto: SubscribeDto) {
    return {
      message: 'Check your inbox to confirm your subscription',
      data: await this.service.subscribe(dto.email),
    };
  }

  @Get('confirm')
  @ApiOperation({ summary: 'Confirm a subscription with the emailed token' })
  async confirm(@Query('token') token: string) {
    return {
      message: 'Subscription confirmed',
      data: await this.service.confirm(token),
    };
  }

  @Get('unsubscribe')
  @ApiOperation({ summary: 'One-click unsubscribe' })
  async unsubscribe(@Query('token') token: string) {
    return {
      message: 'You have been unsubscribed',
      data: await this.service.unsubscribe(token),
    };
  }

  @Get('subscribers')
  @ApiBearerAuth('access-token')
  @UseGuards(AuthGuard('admin'))
  async list(
    @Query('status') status?: string,
    @Query('q') q?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    const r = await this.service.list({
      status,
      q,
      page: Number(page) || 1,
      limit: Number(limit) || 20,
    });
    return {
      message: 'Subscribers retrieved successfully',
      meta: r.meta,
      data: r.data,
    };
  }

  @Get('subscribers/export')
  @ApiBearerAuth('access-token')
  @UseGuards(AuthGuard('admin'))
  @ApiOperation({
    summary: 'CSV of subscribers (?status=confirmed by default)',
  })
  async export(@Res() res: Response, @Query('status') status?: string) {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="newsletter-subscribers.csv"',
    );
    res.send(await this.service.exportCsv(status));
  }

  @Delete('subscribers/:id')
  @ApiBearerAuth('access-token')
  @UseGuards(AuthGuard('admin'))
  async remove(@Param('id') id: string) {
    return { data: await this.service.remove(id) };
  }
}
