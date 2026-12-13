import { Controller, Get, Param, Query, Res, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import AuthGuard from '../../middlewares/auth.guard';
import { AnalyticsService, type FeeFilters } from './analytics.service';
import { toCsv } from './csv';

@ApiTags('Analytics')
@ApiBearerAuth('access-token')
@UseGuards(AuthGuard('admin'))
@Controller('analytics')
export class AnalyticsController {
  constructor(private readonly service: AnalyticsService) {}

  @Get(':report')
  @ApiOperation({
    summary:
      'Report rows (funnel | revenue | training | assessments | fees); add ?format=csv to download',
  })
  @ApiQuery({ name: 'format', required: false, enum: ['json', 'csv'] })
  @ApiQuery({ name: 'year', required: false, description: 'revenue only' })
  @ApiQuery({
    name: 'from',
    required: false,
    description: 'fees only: signed on/after (ISO date)',
  })
  @ApiQuery({
    name: 'to',
    required: false,
    description: 'fees only: signed before (ISO date)',
  })
  @ApiQuery({
    name: 'paymentStatus',
    required: false,
    enum: ['unpaid', 'paid', 'refunded'],
    description: 'fees only',
  })
  async report(
    @Param('report') report: string,
    @Res() res: Response,
    @Query('format') format?: string,
    @Query('year') year?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('paymentStatus') paymentStatus?: string,
  ) {
    const rows = await this.service.run(
      report,
      year ? Number(year) : undefined,
      {
        from: typeof from === 'string' ? from : undefined,
        to: typeof to === 'string' ? to : undefined,
        paymentStatus: paymentStatus as FeeFilters['paymentStatus'],
      },
    );
    if (format === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${report}-report.csv"`,
      );
      res.send(toCsv(rows));
      return;
    }
    res.json({ success: true, message: 'Report generated', data: rows });
  }
}
