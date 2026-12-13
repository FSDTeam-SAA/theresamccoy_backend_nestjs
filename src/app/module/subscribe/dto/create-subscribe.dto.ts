import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';

export class CreateSubscribeDto {
  @ApiPropertyOptional({ example: '' })
  @IsString()
  @IsOptional()
  planName!: string;

  @ApiPropertyOptional({ example: '', type: Number })
  @Type(() => Number)
  @IsNumber()
  @IsOptional()
  price!: number;

  @ApiPropertyOptional({ example: '', type: [String] })
  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  features?: string[];

  @ApiPropertyOptional({
    example: 30,
    type: Number,
    description:
      'Days a purchase stays active; 0 (default) means it never lapses',
  })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(3650)
  @IsOptional()
  durationDays?: number;
}
