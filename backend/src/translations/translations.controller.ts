import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  Query,
  UseGuards,
  Request,
} from '@nestjs/common';
import { TranslationsService } from './translations.service.js';
import { UpdateTranslationDto, FindTranslationsDto } from './dtos.js';
import { SUPER_ADMIN_GUARD } from '../auth/super-admin.guard.js';
import { ForbiddenException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';

@Controller('translations')
export class TranslationsController {
  constructor(
    private service: TranslationsService,
    private audit: AuditService,
  ) {}

  @Get()
  @UseGuards(SUPER_ADMIN_GUARD)
  async findAll(
    @Query() dto: FindTranslationsDto,
    @Request() req: { user: { role: string[] } },
  ) {
    return this.service.findAll({
      page: dto.page,
      pageSize: dto.pageSize,
      lang: dto.lang,
      search: dto.search,
    });
  }

  @Get('key/:key')
  @UseGuards(SUPER_ADMIN_GUARD)
  async findOne(@Param('key') key: string) {
    return this.service.findOne(key);
  }

  @Post()
  @UseGuards(SUPER_ADMIN_GUARD)
  async update(
    @Body() dto: UpdateTranslationDto,
    @Request() req: { user: { role: string[]; id: string } },
  ) {
    const user = req.user;
    if (!user?.role?.includes('SUPER_ADMIN')) {
      throw new ForbiddenException('Only SUPER_ADMIN can edit translations');
    }
    return this.service.update(dto.key, dto.lang, dto.value, user.id);
  }

  // Public read-only: all non-empty strings for a given locale, no pagination
  @Get('i18n/:locale')
  async i18n(@Param() param: { locale: string }) {
    // Only allow supported locales
    const locale = param.locale as 'am' | 'om' | 'so';
    if (locale !== 'am' && locale !== 'om' && locale !== 'so') {
      throw new ForbiddenException('Unsupported locale');
    }
    return this.service.i18n(locale);
  }
}