import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import AuthGuard from '../../middlewares/auth.guard';
import {
  ReadMessagesDto,
  CreateEngagementDto,
  DeclineEngagementDto,
  SendEngagementMessageDto,
  SendMessageDto,
  SignEngagementDto,
} from './dto/create-engagement.dto';
import { CreateMilestoneDto, UpdateMilestoneDto } from './dto/milestone.dto';
import { EngagementService } from './engagement.service';
@ApiTags('engagement')
@ApiBearerAuth('access-token')
@Controller('engagement')
export class EngagementController {
  constructor(private readonly service: EngagementService) {}

  @Post()
  @UseGuards(AuthGuard('admin'))
  create(@Body() dto: CreateEngagementDto, @Req() req: Request) {
    return this.service.create(dto, req.user!);
  }
  @Get()
  @UseGuards(AuthGuard('admin', 'business', 'bookkeeper'))
  list(@Req() req: Request) {
    return this.service.findAll(req.user!);
  }
  @Get('signing-mode')
  @ApiOperation({
    summary:
      'How contracts are signed: "docusign" (embedded e-signature) or "typed" (typed name)',
  })
  @UseGuards(AuthGuard('admin', 'business', 'bookkeeper'))
  signingMode() {
    return this.service.signingMode();
  }
  @Get('messages/inbox')
  @ApiOperation({
    summary: 'Get unified chat inbox threads for the Messages page',
  })
  @UseGuards(AuthGuard('admin', 'business', 'bookkeeper'))
  inboxMessages(@Req() req: Request) {
    return this.service.getMessagesInbox(req.user!);
  }
  @Get('support/messages')
  @ApiOperation({
    summary: 'Get Platform Support messages for the authenticated user',
  })
  @UseGuards(AuthGuard('admin', 'business', 'bookkeeper'))
  supportList(@Req() req: Request, @Query('userId') userId?: string) {
    return this.service.listSupportMessages(req.user!, userId);
  }
  @Post('support/messages')
  @ApiOperation({
    summary: 'Send a message to Platform Support (or reply as admin)',
  })
  @UseGuards(AuthGuard('admin', 'business', 'bookkeeper'))
  supportSend(
    @Req() req: Request,
    @Body() dto: SendMessageDto,
    @Query('userId') userId?: string,
  ) {
    return this.service.sendSupportMessage(req.user!, dto.text, userId);
  }
  @Get('inbox/me')
  @UseGuards(AuthGuard('business', 'bookkeeper'))
  @ApiOperation({
    summary: 'Message threads, latest previews and unread counts',
  })
  async inbox(@Req() req: Request) {
    return { data: await this.service.inbox(req.user!) };
  }

  @Patch(':id/messages/read')
  @UseGuards(AuthGuard('business', 'bookkeeper'))
  async read(
    @Param('id') id: string,
    @Req() req: Request,
    @Body() dto: ReadMessagesDto,
  ) {
    return {
      data: await this.service.markMessagesRead(id, req.user!, dto.through),
    };
  }
  @Get(':id')
  @UseGuards(AuthGuard('admin', 'business', 'bookkeeper'))
  get(@Param('id') id: string, @Req() req: Request) {
    return this.service.findOne(id, req.user!);
  }
  @Post(':id/decline')
  @ApiOperation({ summary: 'Decline a pending engagement contract' })
  @UseGuards(AuthGuard('bookkeeper', 'business'))
  decline(
    @Param('id') id: string,
    @Req() req: Request,
    @Body() dto?: DeclineEngagementDto,
  ) {
    return this.service.decline(id, req.user!, dto?.reason);
  }
  @Post(':id/sign')
  @UseGuards(AuthGuard('bookkeeper', 'business'))
  sign(
    @Param('id') id: string,
    @Req() req: Request,
    @Body() dto: SignEngagementDto,
  ) {
    return this.service.sign(id, req.user!, dto, {
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }
  @Post(':id/payment')
  @UseGuards(AuthGuard('business'))
  pay(@Param('id') id: string, @Req() req: Request) {
    return this.service.initiatePayment(id, req.user!);
  }
  @Get(':id/contacts')
  @UseGuards(AuthGuard('bookkeeper', 'business'))
  @SetMetadata('unlockedContacts', true)
  contacts(@Param('id') id: string, @Req() req: Request) {
    return this.service.contacts(id, req.user!);
  }
  @Post(':id/messages')
  @UseGuards(AuthGuard('bookkeeper', 'business'))
  send(
    @Param('id') id: string,
    @Req() req: Request,
    @Body() dto: SendEngagementMessageDto,
  ) {
    return this.service.sendMessage(id, req.user!, dto.text, dto.attachments);
  }
  @Get(':id/messages')
  @UseGuards(AuthGuard('bookkeeper', 'business'))
  messages(
    @Param('id') id: string,
    @Req() req: Request,
    @Query('before') before?: string,
  ) {
    return this.service.listMessages(id, req.user!, before);
  }

  @Post(':id/milestones')
  @UseGuards(AuthGuard('business', 'admin'))
  @ApiOperation({ summary: 'Add a milestone to an active engagement' })
  addMilestone(
    @Param('id') id: string,
    @Req() req: Request,
    @Body() dto: CreateMilestoneDto,
  ) {
    return this.service.addMilestone(id, req.user!, dto);
  }

  @Patch(':id/milestones/:milestoneId')
  @UseGuards(AuthGuard('business', 'bookkeeper', 'admin'))
  @ApiOperation({
    summary:
      'Business edits a milestone; the bookkeeper may only change its status',
  })
  updateMilestone(
    @Param('id') id: string,
    @Param('milestoneId') milestoneId: string,
    @Req() req: Request,
    @Body() dto: UpdateMilestoneDto,
  ) {
    return this.service.updateMilestone(id, milestoneId, req.user!, dto);
  }

  @Delete(':id/milestones/:milestoneId')
  @UseGuards(AuthGuard('business', 'admin'))
  @ApiOperation({ summary: 'Remove a milestone' })
  removeMilestone(
    @Param('id') id: string,
    @Param('milestoneId') milestoneId: string,
    @Req() req: Request,
  ) {
    return this.service.removeMilestone(id, milestoneId, req.user!);
  }

  @Patch(':id/complete')
  @UseGuards(AuthGuard('business', 'admin'))
  @ApiOperation({
    summary: 'Business owner or admin completes an active engagement',
  })
  complete(@Param('id') id: string, @Req() req: Request) {
    return this.service.complete(id, req.user!);
  }
}
