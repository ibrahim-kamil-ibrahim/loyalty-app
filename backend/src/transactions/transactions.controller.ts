import { Controller, Get, Param, ParseUUIDPipe, Query, Req, Res } from '@nestjs/common';
import { ApiOkResponse, ApiProduces, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { Role } from '../generated/prisma/client.js';
import { Roles } from '../common/decorators/roles.decorator.js';
import type { AuthenticatedRequest } from '../common/auth.types.js';
import { requireUser } from '../coin-engine/client.controller.js';
import { TransactionQuery } from './dto/transaction.query.js';
import { TransactionsService } from './transactions.service.js';

/** Owner: the business ledger with filters. */
@ApiTags('transactions')
@Controller('businesses/:businessId/transactions')
export class TransactionsController {
  constructor(private readonly transactions: TransactionsService) {}

  @Get()
  @Roles(Role.OWNER)
  @ApiOkResponse({
    description: 'Cursor-paginated ledger rows; filter by date, type, staff, customer.',
  })
  @ApiProduces('application/json', 'text/csv')
  async list(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Query() query: TransactionQuery,
    @Res({ passthrough: true }) response: Response,
  ): Promise<unknown> {
    const user = requireUser(request);

    if (query.format === 'csv') {
      const csv = await this.transactions.exportCsv(user, businessId, query);
      response.setHeader('Content-Type', 'text/csv; charset=utf-8');
      response.setHeader('Content-Disposition', 'attachment; filename="transactions.csv"');
      return csv;
    }

    return this.transactions.list(user, businessId, query);
  }
}
