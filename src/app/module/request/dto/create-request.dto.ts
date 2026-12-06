import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsDate,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';

export class CreateRequestDto {
  @ApiPropertyOptional({ example: 'E-commerce Bookkeeping Setup' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  projectTitle?: string;

  @ApiPropertyOptional({ example: 2400 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  projectValue?: number;

  @ApiPropertyOptional({ example: '2026-12-31T00:00:00.000Z' })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  deadline?: Date;

  @ApiPropertyOptional({ example: 'Need Shopify + QuickBooks setup.' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;
}
