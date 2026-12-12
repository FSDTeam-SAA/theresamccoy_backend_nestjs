import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Query,
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiConsumes,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import type { Readable } from 'stream';
import { fileUpload } from '../../helpers/fileUploder';
import AuthGuard from '../../middlewares/auth.guard';
import { DocumentService } from './document.service';

@ApiTags('Documents')
@ApiBearerAuth('access-token')
@UseGuards(AuthGuard('bookkeeper', 'business', 'admin'))
@Controller('documents')
export class DocumentController {
  constructor(private readonly service: DocumentService) {}

  @Post()
  @ApiOperation({
    summary:
      'Upload a document (multipart: file, title, category, engagementId?)',
  })
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', fileUpload.vaultUploadConfig))
  async create(
    @Req() req: Request,
    @UploadedFile() file: Express.Multer.File,
    @Body() body: { title?: string; category?: string; engagementId?: string },
  ) {
    return {
      message: 'Document uploaded successfully',
      data: await this.service.create(req.user!, file, body),
    };
  }

  @Get()
  @ApiOperation({ summary: "My documents, or an engagement's documents" })
  @ApiQuery({ name: 'engagementId', required: false })
  @ApiQuery({ name: 'category', required: false })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'limit', required: false })
  async list(
    @Req() req: Request,
    @Query('engagementId') engagementId?: string,
    @Query('category') category?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    const r = await this.service.list(req.user!, {
      engagementId,
      category,
      page: Number(page) || 1,
      limit: Number(limit) || 20,
    });
    return {
      message: 'Documents retrieved successfully',
      meta: r.meta,
      data: r.data,
    };
  }

  @Post(':id/versions')
  @ApiOperation({ summary: 'Upload a new version of a document' })
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', fileUpload.vaultUploadConfig))
  async addVersion(
    @Req() req: Request,
    @Param('id') id: string,
    @UploadedFile() file: Express.Multer.File,
  ) {
    return {
      message: 'Version uploaded successfully',
      data: await this.service.addVersion(req.user!, id, file),
    };
  }

  @Get(':id/download')
  @ApiOperation({ summary: 'Download the latest (or ?version=N) file' })
  @ApiQuery({ name: 'version', required: false })
  async download(
    @Req() req: Request,
    @Res() res: Response,
    @Param('id') id: string,
    @Query('version') version?: string,
  ) {
    const { version: v, body } = await this.service.download(
      req.user!,
      id,
      Number(version) || undefined,
    );
    res.setHeader('Content-Type', v.mime);
    res.setHeader('Content-Length', String(v.size));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(v.originalName)}`,
    );
    (body as Readable).pipe(res);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete a document and all its versions' })
  async remove(@Req() req: Request, @Param('id') id: string) {
    return {
      message: 'Document deleted successfully',
      data: await this.service.remove(req.user!, id),
    };
  }
}
