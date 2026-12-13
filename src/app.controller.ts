import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import { ApiExcludeEndpoint } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { Response } from 'express';
import { AppService } from './app.service';

@Controller()
export class AppController {
  constructor(private readonly appService: AppService) {}

  @Get()
  getHello() {
    return this.appService.getHello();
  }

  /** 200 when the API and MongoDB are reachable, 503 otherwise. */
  @Get('health')
  @SkipThrottle()
  @ApiExcludeEndpoint()
  async health(@Res() res: Response) {
    const report = await this.appService.health();
    res
      .status(
        report.status === 'ok' ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE,
      )
      .json(report);
  }
}
