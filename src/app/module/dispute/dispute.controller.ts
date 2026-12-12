import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  IsBoolean,
  IsIn,
  IsMongoId,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import type { Request } from 'express';
import AuthGuard from '../../middlewares/auth.guard';
import { DisputeService } from './dispute.service';

class OpenDisputeDto {
  @IsMongoId() engagementId!: string;
  @IsString() @MaxLength(2000) reason!: string;
}
class MessageDto {
  @IsString() @MaxLength(5000) text!: string;
}
class StatusDto {
  @IsIn(['open', 'under_review']) status!: 'open' | 'under_review';
}
class ResolveDto {
  @IsOptional() @IsString() @MaxLength(2000) note?: string;
  @IsOptional() @IsBoolean() refund?: boolean;
}

@ApiTags('Disputes')
@ApiBearerAuth('access-token')
@Controller('disputes')
export class DisputeController {
  constructor(private readonly service: DisputeService) {}

  @Post()
  @UseGuards(AuthGuard('business', 'bookkeeper'))
  @ApiOperation({
    summary: 'Open a dispute about an active or completed engagement',
  })
  async open(@Req() req: Request, @Body() dto: OpenDisputeDto) {
    return {
      message: 'Dispute opened',
      data: await this.service.open(req.user!, dto.engagementId, dto.reason),
    };
  }

  @Get('me')
  @UseGuards(AuthGuard('business', 'bookkeeper'))
  async mine(@Req() req: Request) {
    return { data: await this.service.mine(req.user!) };
  }

  @Get()
  @UseGuards(AuthGuard('admin'))
  @ApiOperation({
    summary: 'Admin: dispute queue (?status=open|under_review|resolved)',
  })
  async list(
    @Query('status') status?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    const r = await this.service.list(
      status,
      Number(page) || 1,
      Number(limit) || 20,
    );
    return {
      message: 'Disputes retrieved successfully',
      meta: r.meta,
      data: r.data,
    };
  }

  @Get(':id')
  @UseGuards(AuthGuard('admin', 'business', 'bookkeeper'))
  async get(@Req() req: Request, @Param('id') id: string) {
    return { data: await this.service.get(req.user!, id) };
  }

  @Post(':id/messages')
  @UseGuards(AuthGuard('admin', 'business', 'bookkeeper'))
  async message(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() dto: MessageDto,
  ) {
    return { data: await this.service.addMessage(req.user!, id, dto.text) };
  }

  @Patch(':id/status')
  @UseGuards(AuthGuard('admin'))
  async status(@Param('id') id: string, @Body() dto: StatusDto) {
    return { data: await this.service.setStatus(id, dto.status) };
  }

  @Post(':id/resolve')
  @UseGuards(AuthGuard('admin'))
  @ApiOperation({
    summary: 'Admin: resolve a dispute, optionally refunding the platform fee',
  })
  async resolve(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() dto: ResolveDto,
  ) {
    return {
      message: 'Dispute resolved',
      data: await this.service.resolve(
        req.user!,
        id,
        dto.note,
        dto.refund === true,
      ),
    };
  }
}
