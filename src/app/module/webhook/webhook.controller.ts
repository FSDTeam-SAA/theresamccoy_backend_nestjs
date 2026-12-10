import {
  BadRequestException,
  Controller,
  Post,
  Headers,
  Req,
  Res,
  HttpCode,
  type RawBodyRequest,
} from '@nestjs/common';
import { WebhookService } from './webhook.service';
import type { Request, Response } from 'express';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';

@ApiTags('webhook')
// Stripe retries and bursts from shared IPs; authenticity is enforced by signature checks.
@SkipThrottle()
@Controller('webhook')
export class WebhookController {
  constructor(private readonly webhookService: WebhookService) {}

  @Post()
  @HttpCode(200)
  @ApiOperation({ summary: 'Stripe webhook handler' })
  async handleWebhook(
    @Req() req: RawBodyRequest<Request>,
    @Res() res: Response,
    @Headers('stripe-signature') sig: string,
  ) {
    if (!req.rawBody || !sig)
      throw new BadRequestException(
        'Raw body and Stripe signature are required',
      );
    return this.webhookService.handleWebhook(req.rawBody!, sig, res);
  }
}
