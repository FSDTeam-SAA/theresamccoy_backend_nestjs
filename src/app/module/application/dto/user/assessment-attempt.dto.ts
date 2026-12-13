import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsIn,
  IsMongoId,
  IsOptional,
  ValidateNested,
} from 'class-validator';
import {
  INTEGRITY_EVENT_TYPES,
  type IntegrityEventType,
} from '../../entities/application-submission.entity';

export class StartAssessmentDto {
  @ApiProperty({ description: 'Published assessment form to start' })
  @IsMongoId()
  formId!: string;
}

export class IntegrityEventDto {
  @ApiProperty({ enum: INTEGRITY_EVENT_TYPES })
  @IsIn(INTEGRITY_EVENT_TYPES)
  type!: IntegrityEventType;

  @ApiPropertyOptional({
    description:
      'When it happened (browser time); clamped to the attempt window on the server.',
  })
  @IsOptional()
  @IsDateString()
  at?: string;
}

export class RecordIntegrityDto {
  @ApiProperty({ type: [IntegrityEventDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => IntegrityEventDto)
  events!: IntegrityEventDto[];
}
