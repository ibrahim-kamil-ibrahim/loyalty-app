import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Role } from '../generated/prisma/client.js';
import { Roles } from '../common/decorators/roles.decorator.js';
import type { AuthenticatedRequest } from '../common/auth.types.js';
import { requireUser } from '../coin-engine/client.controller.js';
import {
  IncomeExpenseAccountResponse,
  IncomeExpenseEntryResponse,
  IncomeExpenseHistoryResponse,
  IncomeExpenseQuery,
  IncomeExpenseSummaryQuery,
  IncomeExpenseSummaryResponse,
  UpsertIncomeExpenseEntryInput,
} from './dto/income-expense.dto.js';
import { IncomeExpenseService } from './income-expense.service.js';

@ApiTags('owner-income-expense')
@ApiBearerAuth()
@Controller('owner/income-expense')
export class IncomeExpenseController {
  constructor(private readonly service: IncomeExpenseService) {}

  @Get('accounts')
  @Roles(Role.OWNER)
  @ApiOkResponse({ type: [IncomeExpenseAccountResponse] })
  accounts(@Req() request: AuthenticatedRequest) {
    return this.service.listAccounts(requireUser(request));
  }

  @Get('entries')
  @Roles(Role.OWNER)
  entries(@Req() request: AuthenticatedRequest, @Query() query: IncomeExpenseQuery) {
    return this.service.listEntries(requireUser(request), query);
  }

  @Get('entries/export.csv')
  @Roles(Role.OWNER)
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="income-expense.csv"')
  exportCsv(@Req() request: AuthenticatedRequest, @Query() query: IncomeExpenseQuery) {
    return this.service.exportCsv(requireUser(request), query);
  }

  @Get('entries/:entryId/history')
  @Roles(Role.OWNER)
  @ApiOkResponse({ type: [IncomeExpenseHistoryResponse] })
  history(
    @Req() request: AuthenticatedRequest,
    @Param('entryId', ParseUUIDPipe) entryId: string,
  ) {
    return this.service.entryHistory(requireUser(request), entryId);
  }

  @Post('entries')
  @Roles(Role.OWNER)
  @ApiOkResponse({ type: IncomeExpenseEntryResponse })
  create(@Req() request: AuthenticatedRequest, @Body() input: UpsertIncomeExpenseEntryInput) {
    return this.service.createEntry(requireUser(request), input);
  }

  @Patch('entries/:entryId')
  @Roles(Role.OWNER)
  @ApiOkResponse({ type: IncomeExpenseEntryResponse })
  update(
    @Req() request: AuthenticatedRequest,
    @Param('entryId', ParseUUIDPipe) entryId: string,
    @Body() input: UpsertIncomeExpenseEntryInput,
  ) {
    return this.service.updateEntry(requireUser(request), entryId, input);
  }

  @Delete('entries/:entryId')
  @Roles(Role.OWNER)
  remove(
    @Req() request: AuthenticatedRequest,
    @Param('entryId', ParseUUIDPipe) entryId: string,
  ) {
    return this.service.deleteEntry(requireUser(request), entryId);
  }

  @Get('summary')
  @Roles(Role.OWNER)
  @ApiOkResponse({ type: IncomeExpenseSummaryResponse })
  summary(@Req() request: AuthenticatedRequest, @Query() query: IncomeExpenseSummaryQuery) {
    return this.service.summary(requireUser(request), query.accountId, query.month);
  }
}
