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
import { BlogService, type PostInput } from './blog.service';

@ApiTags('Blog')
@Controller('blog')
export class BlogController {
  constructor(private readonly service: BlogService) {}

  @Get()
  @SetMetadata('publicContent', true)
  @ApiOperation({
    summary:
      'Published posts (no body), newest first. Filters: type, category, q, page, limit',
  })
  async list(
    @Query('type') type?: string,
    @Query('category') category?: string,
    @Query('q') q?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    const r = await this.service.list({
      admin: false,
      type,
      category,
      q,
      page: Number(page) || 1,
      limit: Number(limit) || 12,
    });
    return {
      message: 'Posts retrieved successfully',
      meta: r.meta,
      data: r.data,
    };
  }

  @Get('admin/all')
  @ApiBearerAuth('access-token')
  @UseGuards(AuthGuard('admin'))
  async adminList(
    @Query('type') type?: string,
    @Query('q') q?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    const r = await this.service.list({
      admin: true,
      type,
      q,
      page: Number(page) || 1,
      limit: Number(limit) || 20,
    });
    return {
      message: 'Posts retrieved successfully',
      meta: r.meta,
      data: r.data,
    };
  }

  @Get('admin/:id')
  @ApiBearerAuth('access-token')
  @UseGuards(AuthGuard('admin'))
  async adminGet(@Param('id') id: string) {
    return { data: await this.service.adminGet(id) };
  }

  @Post()
  @ApiBearerAuth('access-token')
  @UseGuards(AuthGuard('admin'))
  async create(@Req() req: Request, @Body() body: PostInput) {
    return {
      message: 'Post created',
      data: await this.service.create(req.user!.id, body ?? {}),
    };
  }

  @Patch(':id')
  @ApiBearerAuth('access-token')
  @UseGuards(AuthGuard('admin'))
  async update(@Param('id') id: string, @Body() body: PostInput) {
    return {
      message: 'Post updated',
      data: await this.service.update(id, body ?? {}),
    };
  }

  @Delete(':id')
  @ApiBearerAuth('access-token')
  @UseGuards(AuthGuard('admin'))
  async remove(@Param('id') id: string) {
    return { message: 'Post deleted', data: await this.service.remove(id) };
  }

  @Get(':slug')
  @SetMetadata('publicContent', true)
  @ApiOperation({
    summary: 'One published post by slug (includes the Markdown body)',
  })
  async bySlug(@Param('slug') slug: string) {
    return { data: await this.service.publicBySlug(slug) };
  }
}
