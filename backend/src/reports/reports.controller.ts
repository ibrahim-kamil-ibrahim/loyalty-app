import { Controller, Get, Param, ParseUUIDPipe, Query, Req, Res } from '@nestjs/common';
import { ApiOkResponse, ApiProduces, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { Role } from '../generated/prisma/client.js';
import { Roles } from '../common/decorators/roles.decorator.js';
import type { AuthenticatedRequest } from '../common/auth.types.js';
import { requireUser } from '../coin-engine/client.controller.js';
import { ReportQuery } from './dto/report.query.js';
import { ReportResponse } from './dto/report.response.js';
import { ReportsService } from './reports.service.js';

/** Owner: coins issued/redeemed, active customers, top services. */
@ApiTags('reports')
@Controller('businesses/:businessId/reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get()
  @Roles(Role.OWNER)
  @ApiOkResponse({ type: ReportResponse, description: 'JSON report, or CSV when format=csv.' })
  @ApiProduces('application/json', 'text/csv')
  async report(
    @Req() request: AuthenticatedRequest,
    @Param('businessId', ParseUUIDPipe) businessId: string,
    @Query() query: ReportQuery,
    @Res({ passthrough: true }) response: Response,
  ): Promise<ReportResponse | string> {
    const result = await this.reports.report(requireUser(request), businessId, query);

    if (result.kind === 'csv') {
      response.setHeader('Content-Type', 'text/csv; charset=utf-8');
      response.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
      return result.csv;
    }

    return result.report;
  }
}
