import { vi } from 'vitest';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service.js';
import { HealthController } from './health.controller.js';

describe('HealthController', () => {
  let controller: HealthController;
  const ping = vi.fn();

  beforeEach(async () => {
    ping.mockReset();

    const moduleRef = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [{ provide: PrismaService, useValue: { ping } }],
    }).compile();

    controller = moduleRef.get(HealthController);
  });

  it('is ok when the database answers', async () => {
    ping.mockResolvedValue(undefined);

    await expect(controller.check()).resolves.toMatchObject({
      status: 'ok',
      service: 'loyalty-api',
      db: 'up',
    });
  });

  it('is degraded when the database is unreachable', async () => {
    ping.mockRejectedValue(new Error('ECONNREFUSED'));

    await expect(controller.check()).resolves.toMatchObject({
      status: 'degraded',
      db: 'down',
    });
  });
});
