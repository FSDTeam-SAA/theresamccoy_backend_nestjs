import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  ValidateNested,
  IsMongoId,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
export const REVIEW_CYCLES = ['30_day', '90_day', 'final'] as const;
export type ReviewCycle = (typeof REVIEW_CYCLES)[number];

export class RatingsDto {
  @ApiPropertyOptional({ minimum: 1, maximum: 5 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  communication?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 5 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  accuracy?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 5 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  timeliness?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 5 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  expertise?: number;
}

export class CreateReviewDto {
  @ApiPropertyOptional({ enum: REVIEW_CYCLES, default: 'final' })
  @IsOptional()
  @IsIn(REVIEW_CYCLES)
  cycle?: ReviewCycle;

  @ApiPropertyOptional({ type: RatingsDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => RatingsDto)
  ratings?: RatingsDto;

  @ApiProperty()
  @IsMongoId()
  engagementId!: string;
  @ApiProperty({ minimum: 1, maximum: 5, example: 5 })
  @IsInt()
  @Min(1)
  @Max(5)
  rating!: number;
  @ApiProperty({ example: 'Professional, accurate and easy to work with.' })
  @IsString()
  @MaxLength(2000)
  comment!: string;
}
