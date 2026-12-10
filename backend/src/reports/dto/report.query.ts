import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsDateString, IsEnum, IsIn, IsOptional } from 'class-validator';

export const REPORT_PERIODS = ['daily', 'weekly', 'monthly'] as const;
export type ReportPeriodName = (typeof REPORT_PERIODS)[number];

/** GET /businesses/:businessId/reports */
export class ReportQuery {
  @ApiPropertyOptional({ enum: REPORT_PERIODS, default: 'daily' })
  @IsOptional()
  @IsIn(REPORT_PERIODS)
  period?: ReportPeriodName;

  @ApiPropertyOptional({ description: 'ISO date-time (default: 30 days ago).' })
  @IsOptional()
  @IsDateString()
  from?: string;

  @ApiPropertyOptional({ description: 'ISO date-time (default: now).' })
  @IsOptional()
  @IsDateString()
  to?: string;

  @ApiPropertyOptional({ enum: ['json', 'csv'], default: 'json' })
  @IsOptional()
  @IsEnum(['json', 'csv'] as const)
  format?: 'json' | 'csv';
}
