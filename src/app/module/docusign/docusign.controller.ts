import {
  BadRequestException,
  Controller,
  Headers,
  HttpCode,
  Param,
  Post,
  Req,
  UnauthorizedException,
  UseGuards,
  type RawBodyRequest,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request } from 'express';
import config from '../../config';
import AuthGuard from '../../middlewares/auth.guard';
import { verifyConnectSignature } from './docusign.client';
import { isDocusignEnabled } from './docusign.config';
import { DocusignService } from './docusign.service';

@ApiTags('DocuSign')
@Controller('docusign')
export class DocusignController {
  constructor(private readonly service: DocusignService) {}

  @Post('engagement/:id/sign-url')
  @ApiBearerAuth('access-token')
  @UseGuards(AuthGuard('bookkeeper', 'business'))
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Open the DocuSign signing ceremony for the caller (creates the envelope on first use)',
  })
  signUrl(@Param('id') id: string, @Req() req: Request) {
    return this.service.signingUrl(id, req.user!);
  }

  @Post('engagement/:id/sync')
  @ApiBearerAuth('access-token')
  @UseGuards(AuthGuard('bookkeeper', 'business'))
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Read signature status back from DocuSign after the signer returns to the app',
  })
  sync(@Param('id') id: string, @Req() req: Request) {
    return this.service.sync(id, req.user!);
  }

  /**
   * DocuSign Connect callback. Authenticity comes from the HMAC signature over
   * the raw body; the payload is used only to learn which envelope changed, and
   * the real state is then read from DocuSign's API.
   */
  @Post('connect')
  @SkipThrottle()
  @HttpCode(200)
  @ApiOperation({ summary: 'DocuSign Connect webhook (HMAC-verified)' })
  async connect(
    @Req() req: RawBodyRequest<Request>,
    @Headers('x-docusign-signature-1') sig1?: string,
    @Headers('x-docusign-signature-2') sig2?: string,
  ) {
    if (!isDocusignEnabled()) return { received: false };
    if (!req.rawBody) throw new BadRequestException('Raw body is required');
    if (
      !verifyConnectSignature(
        req.rawBody,
        [sig1, sig2],
        config.docusign.connectHmacKey,
      )
    )
      throw new UnauthorizedException('Invalid signature');
    const envelopeId = envelopeIdFrom(req.body);
    if (envelopeId) await this.service.syncByEnvelope(envelopeId);
    return { received: true };
  }
}

/** Connect (restv2.1 JSON) puts the id at data.envelopeId. */
export function envelopeIdFrom(body: unknown): string | null {
  const data = (body as { data?: { envelopeId?: unknown } } | null)?.data;
  const id = data?.envelopeId;
  return typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id) ? id : null;
}
