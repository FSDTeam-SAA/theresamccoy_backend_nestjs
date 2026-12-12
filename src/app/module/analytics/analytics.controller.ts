import { Controller, Get, Param, Query, Res, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import AuthGuard from '../../middlewares/auth.guard';
import { AnalyticsService } from './analytics.service';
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
      'Report rows (funnel | revenue | training | assessments); add ?format=csv to download',
  })
  @ApiQuery({ name: 'format', required: false, enum: ['json', 'csv'] })
  @ApiQuery({ name: 'year', required: false, description: 'revenue only' })
  async report(
    @Param('report') report: string,
    @Res() res: Response,
    @Query('format') format?: string,
    @Query('year') year?: string,
  ) {
    const rows = await this.service.run(
      report,
      year ? Number(year) : undefined,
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
