import {
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import AuthGuard from '../../middlewares/auth.guard';
import { ShortlistService } from './shortlist.service';

@ApiTags('Shortlist')
@ApiBearerAuth('access-token')
@UseGuards(AuthGuard('business'))
@Controller('shortlist')
export class ShortlistController {
  constructor(private readonly service: ShortlistService) {}

  @Get()
  @ApiOperation({ summary: 'My saved bookkeepers (profile ids, newest first)' })
  async list(@Req() req: Request) {
    return {
      message: 'Shortlist retrieved successfully',
      data: await this.service.list(req.user!.id),
    };
  }

  @Post(':bookkeeperId')
  @ApiOperation({
    summary: 'Save an approved bookkeeper to my shortlist (max 20)',
  })
  async add(@Req() req: Request, @Param('bookkeeperId') bookkeeperId: string) {
    return {
      message: 'Added to shortlist',
      data: await this.service.add(req.user!.id, bookkeeperId),
    };
  }

  @Delete(':bookkeeperId')
  async remove(
    @Req() req: Request,
    @Param('bookkeeperId') bookkeeperId: string,
  ) {
    return {
      message: 'Removed from shortlist',
      data: await this.service.remove(req.user!.id, bookkeeperId),
    };
  }
}
