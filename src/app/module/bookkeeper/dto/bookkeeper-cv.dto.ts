import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';
import { CV_REFINE_SCOPES } from '../../ai/ai.types';
import type { AiCvDocument, CvRefineScope } from '../../ai/ai.types';

export class RefineCvDto {
  @ApiProperty({
    enum: CV_REFINE_SCOPES,
    example: 'summary',
    description: 'Section of the CV to refine',
  })
  @IsEnum(CV_REFINE_SCOPES)
  scope!: CvRefineScope;

  @ApiPropertyOptional({
    example: 0,
    description:
      'Zero-based item index when refining array sections such as experience',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  index?: number;

  @ApiProperty({
    example:
      'Make the summary more concise and emphasize Shopify & Xero reconciliation.',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  instruction!: string;

  @ApiPropertyOptional({
    description:
      'Optional CV JSON override; defaults to the stored generatedCv on the bookkeeper profile',
  })
  @IsOptional()
  @IsObject()
  cv?: AiCvDocument;
}
