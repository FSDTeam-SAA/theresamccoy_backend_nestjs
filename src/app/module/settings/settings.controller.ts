import { Body, Controller, Get, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import AuthGuard from '../../middlewares/auth.guard';
import { SettingsService } from './settings.service';

@ApiTags('Settings')
@ApiBearerAuth('access-token')
@UseGuards(AuthGuard('admin'))
@Controller('settings')
export class SettingsController {
  constructor(private readonly service: SettingsService) {}

  @Get()
  @ApiOperation({
    summary: 'All platform settings with current values and limits',
  })
  async list() {
    return {
      message: 'Settings retrieved successfully',
      data: await this.service.list(),
    };
  }

  @Put()
  @ApiOperation({
    summary: 'Update one or more settings, e.g. { "platformFeePercent": 12 }',
  })
  async update(@Body() body: Record<string, unknown>) {
    return {
      message: 'Settings saved',
      data: await this.service.update(body ?? {}),
    };
  }
}
