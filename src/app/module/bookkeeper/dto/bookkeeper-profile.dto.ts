import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { plainToInstance, Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUrl,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

const parseJson = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (!trimmed) return [];
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return value;
  }
};

const toOptionalNumber = ({ value }: { value: unknown }) => {
  if (value === '' || value === null || value === undefined) return undefined;
  const parsed = Number(value);
  return Number.isNaN(parsed) ? value : parsed;
};

const parseNestedArray = <T>(
  value: unknown,
  dtoClass: new () => T,
): unknown => {
  const parsed = parseJson({ value });
  return Array.isArray(parsed) ? plainToInstance(dtoClass, parsed) : parsed;
};

export class BookkeeperCertificationDto {
  @ApiPropertyOptional({ example: 'https://example.com/certification.pdf' })
  @IsOptional()
  @IsUrl({ protocols: ['https'], require_protocol: true })
  fileUrl?: string;
  @ApiProperty({ example: 'Xero Certified Advisor' })
  @IsString()
  @MaxLength(150)
  title!: string;

  @ApiPropertyOptional({ example: 'Xero' })
  @IsOptional()
  @IsString()
  @MaxLength(150)
  issuer?: string;

  @ApiPropertyOptional({ example: 2024 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1900)
  @Max(2200)
  year?: number;

  @ApiPropertyOptional({ example: 'https://example.com/cert.pdf' })
  @IsOptional()
  @IsUrl({ require_tld: false })
  documentUrl?: string;

  @ApiPropertyOptional({
    description:
      'Index (0-based) of the uploaded file in this request that belongs to this item. ' +
      'If any item sets it, only items that set it receive an uploaded file; ' +
      'otherwise files are matched to items by position.',
    example: 0,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  uploadIndex?: number;
}

export class BookkeeperPortfolioDto {
  @ApiProperty({ example: 'Shopify and Xero Integration' })
  @IsString()
  @MaxLength(200)
  title!: string;

  @ApiPropertyOptional({ example: 'Reduced monthly reconciliation time.' })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @ApiPropertyOptional({ example: 'E-commerce & Retail' })
  @IsOptional()
  @IsString()
  @MaxLength(150)
  department?: string;

  @ApiPropertyOptional({ example: 'https://example.com/case-study.pdf' })
  @IsOptional()
  @IsUrl({ require_tld: false })
  fileUrl?: string;

  @ApiPropertyOptional({
    description:
      'Index (0-based) of the uploaded file in this request that belongs to this item. ' +
      'If any item sets it, only items that set it receive an uploaded file; ' +
      'otherwise files are matched to items by position.',
    example: 0,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  uploadIndex?: number;
}

export class BookkeeperWorkHistoryDto {
  @ApiPropertyOptional({ example: 'Senior Bookkeeper' })
  @IsString()
  @MaxLength(200)
  title!: string;

  @ApiPropertyOptional({ example: 'Retail' })
  @IsOptional()
  @IsString()
  @MaxLength(150)
  industry?: string;

  @ApiPropertyOptional({ example: 'Part-Time' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  employmentType?: string;

  @ApiPropertyOptional({ example: 'Remote' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  workMode?: string;

  @ApiPropertyOptional({ example: 2021 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1950)
  @Max(2200)
  startYear?: number;

  @ApiPropertyOptional({ example: 2025 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1950)
  @Max(2200)
  endYear?: number;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  isCurrent?: boolean;

  @ApiPropertyOptional({
    example: 'Managed full-cycle bookkeeping for retail clients.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;
}

export class UpdateMyBookkeeperProfileDto {
  @ApiPropertyOptional({ example: 'Bachelor of Business Administration' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  educationalQualification?: string;
  @ApiPropertyOptional({ type: [String], example: ['E-commerce', 'Payroll'] })
  @Transform(parseJson)
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  specializations?: string[];
  @ApiPropertyOptional({
    type: 'string',
    format: 'binary',
    description: 'PDF resume',
  })
  @IsOptional()
  uploadResume?: unknown;
  @ApiPropertyOptional({
    type: 'string',
    format: 'binary',
    description: 'Optional PDF cover letter',
  })
  @IsOptional()
  coverLetter?: unknown;
  @ApiPropertyOptional({
    type: 'array',
    items: { type: 'string', format: 'binary' },
    description: 'PDF files in certifications JSON order',
  })
  @IsOptional()
  certificationFiles?: unknown;

  @ApiPropertyOptional({ example: 'Sarah' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  firstName?: string;

  @ApiPropertyOptional({ example: 'Chen' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  lastName?: string;

  @ApiPropertyOptional({ example: 'sarah.chen@example.com' })
  @IsOptional()
  @IsEmail()
  email?: string;

  @ApiPropertyOptional({ example: '+61 412 345 678' })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  phoneNumber?: string;

  @ApiPropertyOptional({ example: 'Sydney' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  city?: string;

  @ApiPropertyOptional({ example: 'NSW' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  state?: string;

  @ApiPropertyOptional({ example: 'Senior Bookkeeper - E-commerce Specialist' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  professionalTitle?: string;

  @ApiPropertyOptional({
    example: 'Experienced bookkeeper specialising in SaaS.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  professionalBio?: string;

  @ApiPropertyOptional({ type: [String], example: ['English', 'Mandarin'] })
  @Transform(parseJson)
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  languages?: string[];

  @ApiPropertyOptional({
    type: [String],
    example: ['Bank Reconciliation', 'Month-end Close'],
  })
  @Transform(parseJson)
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  skills?: string[];

  @ApiPropertyOptional({ example: 'Bachelor of Business Administration' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  lastEducationalQualification?: string;

  @ApiPropertyOptional({ type: [BookkeeperCertificationDto] })
  @Transform(({ value }) => parseNestedArray(value, BookkeeperCertificationDto))
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  certifications?: BookkeeperCertificationDto[];

  @ApiPropertyOptional({ type: [BookkeeperPortfolioDto] })
  @Transform(({ value }) => parseNestedArray(value, BookkeeperPortfolioDto))
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  portfolio?: BookkeeperPortfolioDto[];

  @ApiPropertyOptional({ example: 85 })
  @Transform(toOptionalNumber)
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  hourlyRate?: number;

  @ApiPropertyOptional({ example: 63 })
  @Transform(toOptionalNumber)
  @IsOptional()
  @IsInt()
  @Min(0)
  projectsCompleted?: number;

  @ApiPropertyOptional({ example: 7 })
  @Transform(toOptionalNumber)
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 1 })
  @Min(0)
  yearsOfExperience?: number;

  @ApiPropertyOptional({ example: 'Full-time' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  availability?: string;

  @ApiPropertyOptional({ example: 'E-commerce & SaaS Bookkeeping Specialist' })
  @IsOptional()
  @IsString()
  @MaxLength(250)
  profileTagline?: string;

  @ApiPropertyOptional({ example: 'B.S. in Accounting, State University' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  education?: string;

  @ApiPropertyOptional({
    example: 'Retail, Professional Services, Restaurants',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  industryExperience?: string;

  @ApiPropertyOptional({ type: [BookkeeperWorkHistoryDto] })
  @Transform(({ value }) => parseNestedArray(value, BookkeeperWorkHistoryDto))
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  workHistory?: BookkeeperWorkHistoryDto[];

  @ApiPropertyOptional({ example: 'Bookkeepers Marketplace AI' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  assessmentProvider?: string;

  @ApiPropertyOptional({ type: [String] })
  @Transform(parseJson)
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  assessmentHighlights?: string[];

  @ApiPropertyOptional({
    example: 'I cleaned up two years of backlogged books...',
  })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  ownWordsQuote?: string;

  @ApiPropertyOptional({ example: 'Restaurant group cleanup project' })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  ownWordsContext?: string;

  @ApiPropertyOptional({ type: 'string', format: 'binary' })
  @IsOptional()
  profilePicture?: unknown;

  @ApiPropertyOptional({
    type: 'array',
    items: { type: 'string', format: 'binary' },
    description:
      'Portfolio files in the same order as the portfolio JSON array',
  })
  @IsOptional()
  portfolioFiles?: unknown;

  @ApiPropertyOptional({ type: 'string', format: 'binary' })
  @IsOptional()
  uploadCoverLetter?: unknown;

  @ApiPropertyOptional({
    type: 'array',
    items: { type: 'string', format: 'binary' },
    description:
      'Certification PDF files in the same order as the certifications JSON array',
  })
  @IsOptional()
  certificateDocuments?: unknown;
}
