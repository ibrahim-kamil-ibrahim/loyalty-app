import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class IncomeExpenseAccountResponse {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: ['PERSONAL', 'BUSINESS'] })
  scope!: 'PERSONAL' | 'BUSINESS';

  @ApiProperty()
  name!: string;

  @ApiPropertyOptional({ nullable: true })
  businessId!: string | null;
}

export class UpsertIncomeExpenseEntryInput {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  accountId!: string;

  @ApiProperty({ enum: ['INCOME', 'EXPENSE'] })
  @IsIn(['INCOME', 'EXPENSE'])
  type!: 'INCOME' | 'EXPENSE';

  @ApiProperty({ example: '1250.00' })
  @Matches(/^\d{1,10}(\.\d{1,2})?$/, { message: 'amountEtb must be a decimal with up to 2 places' })
  amountEtb!: string;

  @ApiProperty({ example: 'Sales' })
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  category!: string;

  @ApiPropertyOptional({ example: 'Lunch service' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() || null : value))
  note?: string | null;

  @ApiProperty({ example: '2026-12-30', description: 'Africa/Addis_Ababa calendar date' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'entryDate must be YYYY-MM-DD' })
  entryDate!: string;
}

export class IncomeExpenseEntryResponse {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  accountId!: string;

  @ApiProperty({ enum: ['INCOME', 'EXPENSE'] })
  type!: 'INCOME' | 'EXPENSE';

  @ApiProperty()
  amountEtb!: string;

  @ApiProperty()
  category!: string;

  @ApiPropertyOptional({ nullable: true })
  note!: string | null;

  @ApiProperty()
  entryDate!: string;

  @ApiProperty()
  createdAt!: string;

  @ApiProperty()
  updatedAt!: string;
}

export class IncomeExpenseQuery {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  accountId!: string;

  @ApiPropertyOptional({ enum: ['INCOME', 'EXPENSE'] })
  @IsOptional()
  @IsIn(['INCOME', 'EXPENSE'])
  type?: 'INCOME' | 'EXPENSE';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  category?: string;

  @ApiPropertyOptional({ example: '2026-12-01' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  from?: string;

  @ApiPropertyOptional({ example: '2026-12-31' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  to?: string;

  @ApiPropertyOptional({ example: '2026-12', description: 'Filter to one Addis calendar month' })
  @IsOptional()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/)
  month?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  cursor?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class IncomeExpenseSummaryQuery {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  accountId!: string;

  @ApiProperty({ example: '2026-12' })
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/)
  month!: string;
}

export class IncomeExpenseCategorySummary {
  @ApiProperty({ enum: ['INCOME', 'EXPENSE'] })
  type!: 'INCOME' | 'EXPENSE';

  @ApiProperty()
  category!: string;

  @ApiProperty()
  totalEtb!: string;

  @ApiProperty()
  count!: number;
}

export class IncomeExpenseSummaryResponse {
  @ApiProperty()
  accountId!: string;

  @ApiProperty()
  month!: string;

  @ApiProperty()
  incomeEtb!: string;

  @ApiProperty()
  expenseEtb!: string;

  @ApiProperty()
  netEtb!: string;

  @ApiProperty({ type: [IncomeExpenseCategorySummary] })
  categories!: IncomeExpenseCategorySummary[];
}

export class IncomeExpenseHistoryResponse {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  entryId!: string;

  @ApiProperty({ enum: ['CREATE', 'UPDATE', 'DELETE'] })
  action!: 'CREATE' | 'UPDATE' | 'DELETE';

  @ApiProperty()
  snapshot!: Record<string, unknown>;

  @ApiProperty()
  changedBy!: string;

  @ApiProperty()
  createdAt!: string;
}
