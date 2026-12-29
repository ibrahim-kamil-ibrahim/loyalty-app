import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PrismaService } from './src/prisma/prisma.service';
import { Test } from '@nestjs/testing';

describe('Translations — i18n counts', () => {
  let prisma: PrismaService;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [],
      providers: [PrismaService],
    }).compile();
    prisma = module.get(PrismaService);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('reports am/om/so non-empty counts', async () => {
    const am = await prisma.translation.count({ where: { am: { not: '' } } });
    const om = await prisma.translation.count({ where: { om: { not: '' } } });
    const so = await prisma.translation.count({ where: { so: { not: '' } } });
    const total = await prisma.translation.count();

    console.log('Total:', total, 'Am:', am, 'Om:', om, 'So:', so);

    // Just verify they're reasonable numbers
    expect(typeof am).toBe('number');
    expect(typeof om).toBe('number');
    expect(typeof so).toBe('number');
    expect(total).toBeGreaterThan(0);
  });
});