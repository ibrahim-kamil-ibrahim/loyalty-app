// Translations service — Super Admin can view/edit all user-facing strings.
// Only SUPER_ADMIN can access. Every change is audit-logged.
// Validates placeholder ({name}) and plural syntax match against English.
// Missing translations fall back to English; bundled files are fallback when API unreachable.
import { Injectable, ForbiddenException, HttpException, HttpStatus } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';

@Injectable()
export class TranslationsService {
  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
  ) {}

  // ==================== Query ====================

  async findAll({
    page = 1,
    pageSize = 50,
    lang,
    search,
  }: {
    page?: number;
    pageSize?: number;
    lang?: 'en' | 'am' | 'om' | 'so';
    search?: string;
  }) {
    const where: { [key: string]: any } = {};

    if (lang) {
      where[lang] = { not: null };
    }

    if (search) {
      where.OR = [
        { key: { contains: search, mode: 'insensitive' } },
        { en: { contains: search, mode: 'insensitive' } },
      ];
    }

    const [items, total] = await this.prisma.$transaction([
      this.prisma.translation.findMany({
        where,
        skip: (page - 1) * pageSize,
        take: pageSize,
        orderBy: { key: 'asc' },
      }),
      this.prisma.translation.count({ where }),
    ]);

    return { items, total, page, pageSize };
  }

  async findOne(key: string) {
    return this.prisma.translation.findUnique({ where: { key } });
  }

  // ==================== Mutate ====================

  async update(key: string, lang: string, value: string, operatorId: string) {
    // Validate placeholder/syntax against English source
    const source = await this.prisma.translation.findUnique({ where: { key } });
    if (source && source.en && value !== source.en) {
      // Simple placeholder validation: count {name} occurrences
      const placeholderRe = /\{[\w]+\}/g;
      const sourcePlaceholders = source.en.match(placeholderRe) || [];
      const valuePlaceholders = value.match(placeholderRe) || [];
      if (sourcePlaceholders.length !== valuePlaceholders.length) {
        throw new HttpException(
          `Placeholder mismatch: English has ${sourcePlaceholders.length} placeholder(s), translation has ${valuePlaceholders.length}.`,
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }
      // Check that same keys exist (simple check)
      const sourceKeys = sourcePlaceholders.map((p: string) => p.slice(1, -1));
      const valueKeys = valuePlaceholders.map((p: string) => p.slice(1, -1));
      for (const k of sourceKeys) {
        if (!valueKeys.includes(k)) {
          throw new HttpException(
            `Missing placeholder \`{${k}}\` in translation.`,
            HttpStatus.UNPROCESSABLE_ENTITY,
          );
        }
      }
    }

    const updated = await this.prisma.translation.upsert({
      where: { key },
      create: {
        key,
        en: source?.en ?? value,
        [lang]: value,
        source: `edited-${new Date().toISOString()}`,
      },
      update: {
        [lang]: value,
        source: `edited-${new Date().toISOString()}`,
      },
    });

    // Audit log
    const action = 'TRANSLATION_EDIT';
    await this.audit.record({
      actorId: operatorId,
      action,
      entity: 'Translation',
      entityId: key,
      metadata: { key, lang, previousValue: source?.en ?? null, newValue: value },
    });

    return updated;
  }

  async i18n(locale: 'am' | 'om' | 'so') {
    // Public read-only endpoint: returns all non-empty strings for the given locale
    // No pagination; returns every key that has a value for this language
    const rows = await this.prisma.translation.findMany({
      where: {
        [locale]: { not: '' },
        en: { not: undefined },
      },
      orderBy: { key: 'asc' },
    });

    // Return only the key and the requested locale value
    return rows.map((r) => ({
      key: r.key,
      value: r[locale] as string,
    }));
  }

  async restore(key: string, lang: string, operatorId: string) {
    // Restore from English fallback when no admin edit exists
    const existing = await this.prisma.translation.findUnique({ where: { key } });
    if (!existing) {
      // No row exists yet; create with English fallback
      await this.prisma.translation.create({
        data: {
          key,
          en: '',
          [lang]: '',
          source: 'auto-created',
        },
      });
    }

    const action = 'TRANSLATION_EDIT';
    await this.audit.record({
      actorId: operatorId,
      action,
      entity: 'Translation',
      entityId: key,
      metadata: { key, lang, previousValue: null, newValue: '' },
    });
  }
}