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
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { fileUpload } from '../../helpers/fileUploder';
import AuthGuard from '../../middlewares/auth.guard';
import { CreateTrackDto, UpdateTrackDto } from './dto/track.dto';
import { TrackService } from './track.service';

@ApiTags('Track')
@Controller('track')
export class TrackController {
  constructor(private readonly service: TrackService) {}

  @Get('public')
  @ApiOperation({ summary: 'Public: published specialization tracks' })
  async publicCatalog() {
    return {
      message: 'Tracks retrieved',
      data: await this.service.publicCatalog(),
    };
  }

  @Get('me')
  @ApiBearerAuth('access-token')
  @UseGuards(AuthGuard('bookkeeper'))
  @ApiOperation({ summary: 'My progress on every published track' })
  async mine(@Req() req: Request) {
    return {
      message: 'Tracks retrieved',
      data: await this.service.listMine(req.user!.id),
    };
  }

  @Get('me/:id')
  @ApiBearerAuth('access-token')
  @UseGuards(AuthGuard('bookkeeper'))
  @ApiOperation({ summary: 'One track with each course and my status on it' })
  async mineOne(@Req() req: Request, @Param('id') id: string) {
    return {
      message: 'Track retrieved',
      data: await this.service.getMine(req.user!.id, id),
    };
  }

  @Get('admin')
  @ApiBearerAuth('access-token')
  @UseGuards(AuthGuard('admin'))
  @ApiOperation({ summary: 'Admin: all tracks' })
  async list() {
    return { message: 'Tracks retrieved', data: await this.service.listAll() };
  }

  @Post('admin')
  @ApiBearerAuth('access-token')
  @UseGuards(AuthGuard('admin'))
  @UseInterceptors(FileInterceptor('photo', fileUpload.uploadConfig))
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Admin: create a track' })
  async create(
    @Body() dto: CreateTrackDto,
    @UploadedFile() photo?: Express.Multer.File,
  ) {
    return {
      message: 'Track created',
      data: await this.service.create(dto, photo),
    };
  }

  @Patch('admin/:id')
  @ApiBearerAuth('access-token')
  @UseGuards(AuthGuard('admin'))
  @UseInterceptors(FileInterceptor('photo', fileUpload.uploadConfig))
  @ApiOperation({
    summary: 'Admin: update a track (course order, capstone, publish)',
  })
  async update(
    @Param('id') id: string,
    @Body() dto: UpdateTrackDto,
    @UploadedFile() photo?: Express.Multer.File,
  ) {
    return {
      message: 'Track updated',
      data: await this.service.update(id, dto, photo),
    };
  }

  @Delete('admin/:id')
  @ApiBearerAuth('access-token')
  @UseGuards(AuthGuard('admin'))
  @ApiOperation({
    summary: 'Admin: delete a track (earned credentials stay verifiable)',
  })
  async remove(@Param('id') id: string) {
    return { message: 'Track deleted', data: await this.service.remove(id) };
  }

  @Get('admin/:id/completions')
  @ApiBearerAuth('access-token')
  @UseGuards(AuthGuard('admin'))
  @ApiOperation({ summary: 'Admin: learners who completed a track' })
  async completions(@Param('id') id: string) {
    return {
      message: 'Completions retrieved',
      data: await this.service.completionsFor(id),
    };
  }
}
