import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import AuthGuard from '../../middlewares/auth.guard';
import { NotificationService } from './notification.service';

@ApiTags('Notifications')
@ApiBearerAuth('access-token')
@UseGuards(AuthGuard('bookkeeper', 'business', 'admin'))
@Controller('notifications')
export class NotificationController {
  constructor(private readonly service: NotificationService) {}

  @Get()
  @ApiOperation({ summary: 'My notifications, newest first' })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'limit', required: false, description: 'Max 50' })
  @ApiQuery({ name: 'unreadOnly', required: false, type: Boolean })
  async list(
    @Req() req: Request,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('unreadOnly') unreadOnly?: string,
  ) {
    const result = await this.service.list(req.user!.id, {
      page: Number(page) || 1,
      limit: Number(limit) || 20,
      unreadOnly: unreadOnly === 'true',
    });
    return {
      message: 'Notifications retrieved successfully',
      meta: result.meta,
      data: result.data,
    };
  }

  @Get('unread-count')
  @ApiOperation({ summary: 'Unread badge count' })
  async unreadCount(@Req() req: Request) {
    return {
      message: 'Unread count retrieved successfully',
      data: { unreadCount: await this.service.unreadCount(req.user!.id) },
    };
  }

  // Declared before `:id/read` so "read-all" is not captured as an id.
  @Patch('read-all')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mark all my notifications as read' })
  async markAllRead(@Req() req: Request) {
    return {
      message: 'Notifications marked as read',
      data: await this.service.markAllRead(req.user!.id),
    };
  }

  @Patch(':id/read')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mark one notification as read' })
  async markRead(@Req() req: Request, @Param('id') id: string) {
    return {
      message: 'Notification marked as read',
      data: await this.service.markRead(req.user!.id, id),
    };
  }
}
