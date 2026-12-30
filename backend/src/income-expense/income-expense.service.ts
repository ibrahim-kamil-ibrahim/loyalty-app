import { HttpStatus, Injectable } from '@nestjs/common';
import { decodeCursor, encodeCursor, pageSize } from '../common/pagination.js';
import { apiError } from '../common/api-error.js';
import type { AuthUser } from '../common/auth.types.js';
import { decimalToScaled } from '../coin-engine/coin-math.js';
import { Prisma, Role } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  IncomeExpenseAccountResponse,
  IncomeExpenseEntryResponse,
  IncomeExpenseHistoryResponse,
  IncomeExpenseQuery,
  IncomeExpenseSummaryResponse,
  UpsertIncomeExpenseEntryInput,
} from './dto/income-expense.dto.js';

const AMOUNT_RE = /^\d{1,10}(\.\d{1,2})?$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

function parseDateOnly(value: string | undefined, field: string): Date | undefined {
  if (!value) return undefined;
  if (!DATE_RE.test(value)) {
    throw apiError(HttpStatus.UNPROCESSABLE_ENTITY, 'INVALID_DATE', `${field} must be YYYY-MM-DD.`);
  }
  const [y, m, d] = value.split('-').map(Number);
  const parsed = new Date(Date.UTC(y, m - 1, d));
  if (
    parsed.getUTCFullYear() !== y ||
    parsed.getUTCMonth() !== m - 1 ||
    parsed.getUTCDate() !== d
  ) {
    throw apiError(HttpStatus.UNPROCESSABLE_ENTITY, 'INVALID_DATE', `${field} is not a valid date.`);
  }
  return parsed;
}

function formatDateOnly(value: Date): string {
  return value.toISOString().slice(0, 10);
}

function monthRange(month: string): { start: Date; end: Date } {
  if (!MONTH_RE.test(month)) {
    throw apiError(HttpStatus.UNPROCESSABLE_ENTITY, 'INVALID_MONTH', 'month must be YYYY-MM.');
  }
  const [y, m] = month.split('-').map(Number);
  return {
    start: new Date(Date.UTC(y, m - 1, 1)),
    end: new Date(Date.UTC(y, m, 1)),
  };
}

function formatScaled(value: bigint): string {
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const whole = abs / 100n;
  const fraction = (abs % 100n).toString().padStart(2, '0');
  return `${negative ? '-' : ''}${whole.toString()}.${fraction}`;
}

function normalizeAmount(value: string): { amount: string; santim: bigint } {
  const text = value.trim();
  if (!AMOUNT_RE.test(text)) {
    throw apiError(HttpStatus.UNPROCESSABLE_ENTITY, 'INVALID_AMOUNT', 'Enter a positive ETB amount.');
  }
  try {
    const santim = decimalToScaled(text, 2);
    if (santim <= 0n) {
      throw apiError(HttpStatus.UNPROCESSABLE_ENTITY, 'INVALID_AMOUNT', 'Enter a positive ETB amount.');
    }
    return { amount: formatScaled(santim), santim };
  } catch {
    throw apiError(HttpStatus.UNPROCESSABLE_ENTITY, 'INVALID_AMOUNT', 'Enter a positive ETB amount.');
  }
}

function csvCell(value: string): string {
  // Prevent spreadsheet formula execution from user-supplied notes/categories.
  let safe = value;
  if (/^[=+\-@\t\r]/.test(safe)) safe = `'${safe}`;
  return `"${safe.replaceAll('"', '""')}"`;
}

@Injectable()
export class IncomeExpenseService {
  constructor(private readonly prisma: PrismaService) {}

  private assertOwner(actor: AuthUser): void {
    if (actor.role !== Role.OWNER) {
      throw apiError(HttpStatus.FORBIDDEN, 'ROLE_NOT_ALLOWED', 'Only business owners can use this feature.');
    }
  }

  private async ensureAccounts(actor: AuthUser) {
    this.assertOwner(actor);
    const personal = await this.prisma.incomeExpenseAccount.upsert({
      where: { ownerUserId: actor.sub },
      update: {},
      create: { scope: 'PERSONAL', ownerUserId: actor.sub, name: 'Personal' },
    });
    const businesses = await this.prisma.business.findMany({
      where: { ownerId: actor.sub },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });
    const businessAccounts = await Promise.all(
      businesses.map((business) =>
        this.prisma.incomeExpenseAccount.upsert({
          where: { businessId: business.id },
          update: { name: business.name },
          create: { scope: 'BUSINESS', businessId: business.id, name: business.name },
        }),
      ),
    );
    return [personal, ...businessAccounts];
  }

  async listAccounts(actor: AuthUser): Promise<IncomeExpenseAccountResponse[]> {
    const accounts = await this.ensureAccounts(actor);
    return accounts.map((account) => ({
      id: account.id,
      scope: account.scope,
      name: account.scope === 'PERSONAL' ? 'Personal' : account.name,
      businessId: account.businessId,
    }));
  }

  private async assertAccountAccess(actor: AuthUser, accountId: string) {
    this.assertOwner(actor);
    const account = await this.prisma.incomeExpenseAccount.findUnique({
      where: { id: accountId },
      include: { business: { select: { ownerId: true } } },
    });
    const allowed =
      account != null &&
      ((account.scope === 'PERSONAL' && account.ownerUserId === actor.sub) ||
        (account.scope === 'BUSINESS' && account.business?.ownerId === actor.sub));
    if (!account || !allowed) {
      throw apiError(HttpStatus.FORBIDDEN, 'ACCOUNT_ACCESS_DENIED', 'You do not have access to this account.');
    }
    return account;
  }

  private validateEntry(input: UpsertIncomeExpenseEntryInput) {
    const amount = normalizeAmount(input.amountEtb);
    const category = input.category.trim();
    if (!category) {
      throw apiError(HttpStatus.UNPROCESSABLE_ENTITY, 'CATEGORY_REQUIRED', 'Category is required.');
    }
    if (category.length > 80) {
      throw apiError(HttpStatus.UNPROCESSABLE_ENTITY, 'CATEGORY_TOO_LONG', 'Category is too long.');
    }
    const note = input.note?.trim() || null;
    if (note && note.length > 500) {
      throw apiError(HttpStatus.UNPROCESSABLE_ENTITY, 'NOTE_TOO_LONG', 'Note is too long.');
    }
    const entryDate = parseDateOnly(input.entryDate, 'entryDate')!;
    return { type: input.type, amount, category, note, entryDate };
  }

  private toEntryResponse(row: {
    id: string;
    accountId: string;
    type: string;
    amountEtb: Prisma.Decimal;
    category: string;
    note: string | null;
    entryDate: Date;
    createdAt: Date;
    updatedAt: Date;
  }): IncomeExpenseEntryResponse {
    return {
      id: row.id,
      accountId: row.accountId,
      type: row.type as 'INCOME' | 'EXPENSE',
      amountEtb: row.amountEtb.toFixed(2),
      category: row.category,
      note: row.note,
      entryDate: formatDateOnly(row.entryDate),
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private entrySnapshot(row: {
    type: string;
    amountEtb: Prisma.Decimal;
    category: string;
    note: string | null;
    entryDate: Date;
    deletedAt: Date | null;
  }): Prisma.InputJsonObject {
    return {
      type: row.type,
      amountEtb: row.amountEtb.toFixed(2),
      category: row.category,
      note: row.note,
      entryDate: formatDateOnly(row.entryDate),
      deletedAt: row.deletedAt ? row.deletedAt.toISOString() : null,
    };
  }

  private async findAccessibleEntry(actor: AuthUser, entryId: string) {
    this.assertOwner(actor);
    const entry = await this.prisma.incomeExpenseEntry.findUnique({
      where: { id: entryId },
      include: { account: { include: { business: { select: { ownerId: true } } } } },
    });
    const allowed =
      entry != null &&
      ((entry.account.scope === 'PERSONAL' && entry.account.ownerUserId === actor.sub) ||
        (entry.account.scope === 'BUSINESS' && entry.account.business?.ownerId === actor.sub));
    if (!entry || !allowed) {
      throw apiError(HttpStatus.FORBIDDEN, 'ACCOUNT_ACCESS_DENIED', 'You do not have access to this entry.');
    }
    return entry;
  }

  async createEntry(
    actor: AuthUser,
    input: UpsertIncomeExpenseEntryInput,
  ): Promise<IncomeExpenseEntryResponse> {
    await this.assertAccountAccess(actor, input.accountId);
    const data = this.validateEntry(input);
    const entry = await this.prisma.$transaction(async (tx) => {
      const created = await tx.incomeExpenseEntry.create({
        data: {
          accountId: input.accountId,
          type: data.type,
          amountEtb: new Prisma.Decimal(data.amount.amount),
          category: data.category,
          note: data.note,
          entryDate: data.entryDate,
          createdBy: actor.sub,
          updatedBy: actor.sub,
        },
      });
      await tx.incomeExpenseEntryHistory.create({
        data: {
          accountId: input.accountId,
          entryId: created.id,
          action: 'CREATE',
          snapshot: { after: this.entrySnapshot(created) },
          changedBy: actor.sub,
        },
      });
      return created;
    });
    return this.toEntryResponse(entry);
  }

  async updateEntry(
    actor: AuthUser,
    entryId: string,
    input: UpsertIncomeExpenseEntryInput,
  ): Promise<IncomeExpenseEntryResponse> {
    const existing = await this.findAccessibleEntry(actor, entryId);
    if (existing.accountId !== input.accountId) {
      throw apiError(HttpStatus.UNPROCESSABLE_ENTITY, 'ACCOUNT_MISMATCH', 'Entry does not belong to this account.');
    }
    if (existing.deletedAt) {
      throw apiError(HttpStatus.NOT_FOUND, 'ENTRY_NOT_FOUND', 'Entry not found.');
    }
    const data = this.validateEntry(input);
    const updated = await this.prisma.$transaction(async (tx) => {
      const after = await tx.incomeExpenseEntry.update({
        where: { id: entryId },
        data: {
          type: data.type,
          amountEtb: new Prisma.Decimal(data.amount.amount),
          category: data.category,
          note: data.note,
          entryDate: data.entryDate,
          updatedBy: actor.sub,
        },
      });
      await tx.incomeExpenseEntryHistory.create({
        data: {
          accountId: existing.accountId,
          entryId,
          action: 'UPDATE',
          snapshot: {
            before: this.entrySnapshot(existing),
            after: this.entrySnapshot(after),
          },
          changedBy: actor.sub,
        },
      });
      return after;
    });
    return this.toEntryResponse(updated);
  }

  async deleteEntry(actor: AuthUser, entryId: string): Promise<{ deleted: true }> {
    const existing = await this.findAccessibleEntry(actor, entryId);
    if (existing.deletedAt) {
      throw apiError(HttpStatus.NOT_FOUND, 'ENTRY_NOT_FOUND', 'Entry not found.');
    }
    await this.prisma.$transaction(async (tx) => {
      const now = new Date();
      await tx.incomeExpenseEntry.update({
        where: { id: entryId },
        data: { deletedAt: now, deletedBy: actor.sub, updatedBy: actor.sub },
      });
      await tx.incomeExpenseEntryHistory.create({
        data: {
          accountId: existing.accountId,
          entryId,
          action: 'DELETE',
          snapshot: { before: this.entrySnapshot(existing) },
          changedBy: actor.sub,
        },
      });
    });
    return { deleted: true };
  }

  async entryHistory(actor: AuthUser, entryId: string): Promise<IncomeExpenseHistoryResponse[]> {
    const entry = await this.findAccessibleEntry(actor, entryId);
    const rows = await this.prisma.incomeExpenseEntryHistory.findMany({
      where: { entryId, accountId: entry.accountId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map((row) => ({
      id: row.id,
      entryId: row.entryId,
      action: row.action,
      snapshot:
        typeof row.snapshot === 'object' && row.snapshot !== null && !Array.isArray(row.snapshot)
          ? (row.snapshot as Record<string, unknown>)
          : {},
      changedBy: row.changedBy,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  private buildFilterWhere(
    accountId: string,
    query: Omit<IncomeExpenseQuery, 'accountId'>,
  ): Prisma.IncomeExpenseEntryWhereInput {
    const from = parseDateOnly(query.from, 'from');
    const to = parseDateOnly(query.to, 'to');
    if (from && to && from > to) {
      throw apiError(HttpStatus.UNPROCESSABLE_ENTITY, 'INVALID_DATE_RANGE', 'from must be before to.');
    }
    let entryDate: Prisma.DateTimeFilter | undefined;
    if (query.month) {
      const range = monthRange(query.month);
      entryDate = { gte: range.start, lt: range.end };
    } else if (from || to) {
      entryDate = {
        ...(from ? { gte: from } : {}),
        ...(to ? { lte: to } : {}),
      };
    }
    const search = query.search?.trim();
    return {
      accountId,
      deletedAt: null,
      ...(query.type ? { type: query.type } : {}),
      ...(query.category?.trim() ? { category: query.category.trim() } : {}),
      ...(entryDate ? { entryDate } : {}),
      ...(search
        ? {
            OR: [
              { category: { contains: search, mode: 'insensitive' } },
              { note: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
  }

  async listEntries(actor: AuthUser, query: IncomeExpenseQuery) {
    await this.assertAccountAccess(actor, query.accountId);
    const limit = pageSize(query.limit);
    const where = this.buildFilterWhere(query.accountId, query);
    let cursorWhere: Prisma.IncomeExpenseEntryWhereInput | undefined;
    if (query.cursor) {
      let position;
      try {
        position = decodeCursor(query.cursor);
      } catch {
        throw apiError(HttpStatus.BAD_REQUEST, 'INVALID_CURSOR', 'Invalid pagination cursor.');
      }
      cursorWhere = {
        OR: [
          { entryDate: { lt: position.createdAt } },
          { entryDate: position.createdAt, id: { lt: position.id } },
        ],
      };
    }
    const rows = await this.prisma.incomeExpenseEntry.findMany({
      where: cursorWhere ? { AND: [where, cursorWhere] } : where,
      orderBy: [{ entryDate: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });
    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;
    const last = items.at(-1);
    return {
      data: items.map((row) => this.toEntryResponse(row)),
      nextCursor:
        hasMore && last
          ? encodeCursor({ createdAt: last.entryDate, id: last.id })
          : null,
    };
  }

  async summary(
    actor: AuthUser,
    accountId: string,
    month: string,
  ): Promise<IncomeExpenseSummaryResponse> {
    await this.assertAccountAccess(actor, accountId);
    const range = monthRange(month);
    const groups = await this.prisma.incomeExpenseEntry.groupBy({
      by: ['type', 'category'],
      where: {
        accountId,
        deletedAt: null,
        entryDate: { gte: range.start, lt: range.end },
      },
      _sum: { amountEtb: true },
      _count: { _all: true },
    });
    let income = 0n;
    let expense = 0n;
    const categories = groups.map((group) => {
      const totalText = group._sum.amountEtb?.toFixed(2) ?? '0.00';
      const scaled = decimalToScaled(totalText, 2);
      if (group.type === 'INCOME') income += scaled;
      else expense += scaled;
      return {
        type: group.type as 'INCOME' | 'EXPENSE',
        category: group.category,
        totalEtb: formatScaled(scaled),
        count: group._count._all,
      };
    });
    categories.sort((a, b) => {
      const diff = decimalToScaled(b.totalEtb, 2) - decimalToScaled(a.totalEtb, 2);
      return diff > 0n ? 1 : diff < 0n ? -1 : a.category.localeCompare(b.category);
    });
    return {
      accountId,
      month,
      incomeEtb: formatScaled(income),
      expenseEtb: formatScaled(expense),
      netEtb: formatScaled(income - expense),
      categories,
    };
  }

  async exportCsv(actor: AuthUser, query: IncomeExpenseQuery): Promise<string> {
    await this.assertAccountAccess(actor, query.accountId);
    const where = this.buildFilterWhere(query.accountId, query);
    const rows = await this.prisma.incomeExpenseEntry.findMany({
      where,
      orderBy: [{ entryDate: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      take: 10_000,
    });
    const lines = ['type,amount_etb,category,note,entry_date'];
    for (const row of rows) {
      lines.push(
        [
          csvCell(row.type),
          csvCell(row.amountEtb.toFixed(2)),
          csvCell(row.category),
          csvCell(row.note ?? ''),
          csvCell(formatDateOnly(row.entryDate)),
        ].join(','),
      );
    }
    return `${lines.join('\n')}\n`;
  }
}
