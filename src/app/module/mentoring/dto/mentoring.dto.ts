import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsDate,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class CreateMentoringSessionDto {
  @ApiProperty({ example: 'Dana Whitfield' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  mentorName!: string;

  @ApiProperty({ example: '2027-01-20T15:00:00.000Z' })
  @Type(() => Date)
  @IsDate()
  startsAt!: Date;

  @ApiPropertyOptional({ example: 45, minimum: 15, maximum: 240 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(15)
  @Max(240)
  durationMinutes?: number;

  @ApiPropertyOptional({ example: 'Month-end close review' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  topic?: string;

  @ApiPropertyOptional({ example: 'https://meet.example.com/mentoring' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  meetingLink?: string;
}

export class UpdateMentoringSessionDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  mentorName?: string;

  @ApiPropertyOptional({ description: 'Only while the slot is still open' })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  startsAt?: Date;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(15)
  @Max(240)
  durationMinutes?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  topic?: string;

  @ApiPropertyOptional({ description: 'https link; empty string removes it' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  meetingLink?: string;
}

export class SessionNotesDto {
  @ApiPropertyOptional({
    description: 'Notes after the session, or the reason for cancelling',
  })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;
}
