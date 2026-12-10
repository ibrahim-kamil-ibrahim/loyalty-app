import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Public } from '../common/decorators/public.decorator.js';
import { PrismaService } from '../prisma/prisma.service.js';

export type HealthResponse = {
  status: 'ok' | 'degraded';
  service: string;
  db: 'up' | 'down';
  timestamp: string;
  uptime: number;
};

@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @Public()
  @ApiOkResponse({ description: 'Liveness plus a cheap database round-trip.' })
  async check(): Promise<HealthResponse> {
    let db: HealthResponse['db'] = 'down';

    try {
      await this.prisma.ping();
      db = 'up';
    } catch {
      // Keep the process alive: readiness is a deployment concern, not a crash.
    }

    return {
      status: db === 'up' ? 'ok' : 'degraded',
      service: 'loyalty-api',
      db,
      timestamp: new Date().toISOString(),
      uptime: Math.round(process.uptime()),
    };
  }
}
