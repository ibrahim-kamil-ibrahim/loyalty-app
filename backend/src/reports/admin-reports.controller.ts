import { Controller, Get, Query, Req, Res } from '@nestjs/common';
import { ApiOkResponse, ApiProduces, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { Role } from '../generated/prisma/client.js';
import { Roles } from '../common/decorators/roles.decorator.js';
import type { AuthenticatedRequest } from '../common/auth.types.js';
import { requireUser } from '../coin-engine/client.controller.js';
import { ReportQuery } from './dto/report.query.js';
import { ReportResponse } from './dto/report.response.js';
import { ReportsService } from './reports.service.js';

/** Super admin: platform-wide coin activity (same shape as the owner report). */
@ApiTags('admin-reports')
@Controller('admin/reports')
export class AdminReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get()
  @Roles(Role.SUPER_ADMIN)
  @ApiOkResponse({ type: ReportResponse, description: 'JSON report, or CSV when format=csv.' })
  @ApiProduces('application/json', 'text/csv')
  async report(
    @Req() request: AuthenticatedRequest,
    @Query() query: ReportQuery,
    @Res({ passthrough: true }) response: Response,
  ): Promise<ReportResponse | string> {
    void requireUser(request); // authentication is enforced by the global guard
    const result = await this.reports.adminReport(query);

    if (result.kind === 'csv') {
      response.setHeader('Content-Type', 'text/csv; charset=utf-8');
      response.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
      return result.csv;
    }

    return result.report;
  }
}
