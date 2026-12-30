import { Module } from '@nestjs/common';
import { IncomeExpenseController } from './income-expense.controller.js';
import { IncomeExpenseService } from './income-expense.service.js';

@Module({
  controllers: [IncomeExpenseController],
  providers: [IncomeExpenseService],
  exports: [IncomeExpenseService],
})
export class IncomeExpenseModule {}
