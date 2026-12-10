import { ApiProperty } from '@nestjs/swagger';
import type { ReportBucket, ReportPeriod, ReportTotals } from '../report-utils.js';

export class TopServiceResponse {
  @ApiProperty() serviceId!: string;
  @ApiProperty() name!: string;
  @ApiProperty() redemptions!: number;
  @ApiProperty() coins!: number;
}

export class ReportBucketResponse implements ReportBucket {
  @ApiProperty({ example: '2026-12-01' }) bucket!: string;
  @ApiProperty() coinsIssued!: number;
  @ApiProperty() coinsRedeemed!: number;
  @ApiProperty() activeCustomers!: number;
}

export class ReportTotalsResponse implements ReportTotals {
  @ApiProperty() coinsIssued!: number;
  @ApiProperty() coinsRedeemed!: number;
  @ApiProperty() activeCustomers!: number;
  @ApiProperty({ example: '12500.00', description: 'ETB spent on EARN transactions.' })
  amountEtb!: string;
}

export class ReportResponse {
  @ApiProperty({ enum: ['daily', 'weekly', 'monthly'] }) period!: ReportPeriod;
  @ApiProperty() from!: string;
  @ApiProperty() to!: string;
  @ApiProperty({ type: [ReportBucketResponse] }) buckets!: ReportBucketResponse[];
  @ApiProperty({ type: ReportTotalsResponse }) totals!: ReportTotalsResponse;
  @ApiProperty({ type: [TopServiceResponse] }) topServices!: TopServiceResponse[];
}
