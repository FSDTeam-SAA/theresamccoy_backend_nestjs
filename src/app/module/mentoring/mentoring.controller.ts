import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import AuthGuard from '../../middlewares/auth.guard';
import {
  CreateMentoringSessionDto,
  SessionNotesDto,
  UpdateMentoringSessionDto,
} from './dto/mentoring.dto';
import { MentoringService } from './mentoring.service';

@ApiTags('Mentoring')
@ApiBearerAuth('access-token')
@Controller('mentoring')
export class MentoringController {
  constructor(private readonly service: MentoringService) {}

  @Get('slots')
  @UseGuards(AuthGuard('bookkeeper'))
  @ApiOperation({
    summary:
      'Open mentoring slots I can book (meeting link hidden until booked)',
  })
  async slots() {
    return { message: 'Slots retrieved', data: await this.service.listOpen() };
  }

  @Get('me')
  @UseGuards(AuthGuard('bookkeeper'))
  @ApiOperation({
    summary: 'My booked and completed mentoring sessions, with meeting links',
  })
  async mine(@Req() req: Request) {
    return {
      message: 'Sessions retrieved',
      data: await this.service.mine(req.user!.id),
    };
  }

  @Post('slots/:id/book')
  @UseGuards(AuthGuard('bookkeeper'))
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Book an open slot (first come, first served)' })
  async book(@Req() req: Request, @Param('id') id: string) {
    return {
      message: 'Session booked',
      data: await this.service.book(req.user!.id, id),
    };
  }

  @Post(':id/cancel')
  @UseGuards(AuthGuard('bookkeeper'))
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Cancel my booking (allowed until mentoringCancelHours before it starts)',
  })
  async cancel(@Req() req: Request, @Param('id') id: string) {
    return {
      message: 'Booking cancelled',
      data: await this.service.cancelMine(req.user!, id),
    };
  }

  @Get('admin')
  @UseGuards(AuthGuard('admin'))
  @ApiOperation({ summary: 'Admin: all sessions, optionally by status' })
  async list(@Query('status') status?: string) {
    return {
      message: 'Sessions retrieved',
      data: await this.service.listAdmin(status),
    };
  }

  @Post('admin')
  @UseGuards(AuthGuard('admin'))
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Admin: publish a mentoring slot' })
  async create(@Req() req: Request, @Body() dto: CreateMentoringSessionDto) {
    return {
      message: 'Slot created',
      data: await this.service.create(dto, req.user!),
    };
  }

  @Patch('admin/:id')
  @UseGuards(AuthGuard('admin'))
  @ApiOperation({
    summary: 'Admin: edit a slot (time only while open; meeting link any time)',
  })
  async update(
    @Param('id') id: string,
    @Body() dto: UpdateMentoringSessionDto,
  ) {
    return {
      message: 'Session updated',
      data: await this.service.update(id, dto),
    };
  }

  @Delete('admin/:id')
  @UseGuards(AuthGuard('admin'))
  @ApiOperation({ summary: 'Admin: delete an open slot' })
  async remove(@Param('id') id: string) {
    return { message: 'Slot deleted', data: await this.service.remove(id) };
  }

  @Post('admin/:id/cancel')
  @UseGuards(AuthGuard('admin'))
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Admin: cancel a session (a booked learner is notified)',
  })
  async adminCancel(@Param('id') id: string, @Body() dto: SessionNotesDto) {
    return {
      message: 'Session cancelled',
      data: await this.service.cancelByAdmin(id, dto.notes),
    };
  }

  @Post('admin/:id/complete')
  @UseGuards(AuthGuard('admin'))
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Admin: mark a booked session completed, with notes',
  })
  async complete(@Param('id') id: string, @Body() dto: SessionNotesDto) {
    return {
      message: 'Session completed',
      data: await this.service.complete(id, dto.notes),
    };
  }
}
