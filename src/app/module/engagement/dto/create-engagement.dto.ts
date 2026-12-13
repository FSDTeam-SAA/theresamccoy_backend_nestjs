import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  Equals,
  IsArray,
  IsBoolean,
  IsDate,
  IsMongoId,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

export class EngagementScopeItemDto {
  @ApiProperty({ example: 'Chart of Accounts Setup' })
  @IsString()
  @MinLength(1)
  title!: string;

  @ApiPropertyOptional({ example: 'Pending' })
  @IsOptional()
  @IsString()
  status?: string;
}

export class EngagementProjectFileDto {
  @ApiProperty({ example: 'Chart_of_Accounts_v2.xlsx' })
  @IsString()
  @MinLength(1)
  name!: string;

  @ApiProperty({ example: 'https://example.com/files/coa.xlsx' })
  @IsString()
  @MinLength(1)
  url!: string;
}

export class EngagementTimelineItemDto {
  @ApiProperty({ example: 'Project Kickoff' })
  @IsString()
  @MinLength(1)
  title!: string;

  @ApiPropertyOptional({ example: 'Nov 1' })
  @IsOptional()
  @IsString()
  date?: string;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  completed?: boolean;
}
export class CreateEngagementDto {
  @ApiProperty() @IsMongoId() meetingId!: string;
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  projectTitle!: string;
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(10000)
  projectDetails!: string;
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(50000)
  contractText!: string;
  @ApiProperty({
    example: 2500,
    description: 'USD; platform fee is calculated by the backend',
  })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(5)
  @Max(9999999)
  projectValue!: number;
  @ApiProperty({ example: true })
  @IsBoolean()
  @Equals(true)
  businessAgreed!: boolean;
  @ApiProperty({ example: true })
  @IsBoolean()
  @Equals(true)
  bookkeeperAgreed!: boolean;

  @ApiPropertyOptional({ example: '2026-12-31T00:00:00.000Z' })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  deadline?: Date;

  @ApiPropertyOptional({ type: [EngagementScopeItemDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => EngagementScopeItemDto)
  scopeSummary?: EngagementScopeItemDto[];

  @ApiPropertyOptional({ type: [EngagementProjectFileDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => EngagementProjectFileDto)
  projectFiles?: EngagementProjectFileDto[];

  @ApiPropertyOptional({ type: [EngagementTimelineItemDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => EngagementTimelineItemDto)
  timeline?: EngagementTimelineItemDto[];
}

export class DeclineEngagementDto {
  @ApiPropertyOptional({ example: 'Scope or schedule does not match.' })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  reason?: string;
}
export class SignEngagementDto {
  @ApiProperty({ description: 'Typed full name accepting the stored contract' })
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  signature!: string;
  @ApiProperty({ example: true }) @IsBoolean() @Equals(true) accepted!: boolean;
}
export class SendMessageDto {
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(5000) text!: string;
}

export class SendEngagementMessageDto {
  @ApiPropertyOptional({
    description: 'Message text; may be empty when files are attached',
  })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  text?: string;

  @ApiPropertyOptional({
    type: [String],
    description:
      'Vault document ids of files already uploaded to this engagement (POST /documents with engagementId)',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @ArrayUnique()
  @IsMongoId({ each: true })
  attachments?: string[];
}

export class ReadMessagesDto {
  @ApiProperty({
    description: 'Newest displayed message ID; later messages stay unread',
  })
  @IsMongoId()
  through!: string;
}
