import { hash } from '@node-rs/argon2';
import type { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../common/auth.types.js';
import { expectApiError } from '../common/testing/expect-api-error.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { PrivacyService } from './privacy.service.js';

const userFindUnique = vi.fn();
const businessCount = vi.fn();
const transactionRunner = vi.fn();

const tx = {
  deviceToken: { deleteMany: vi.fn() },
  refreshToken: { deleteMany: vi.fn() },
  notification: { deleteMany: vi.fn() },
  staff: { updateMany: vi.fn() },
  incomeExpenseAccount: { deleteMany: vi.fn() },
  user: { update: vi.fn() },
  $executeRaw: vi.fn(),
};

const prisma = {
  user: { findUnique: userFindUnique },
  business: { count: businessCount },
  $transaction: transactionRunner,
} as unknown as PrismaService;

const auditRecord = vi.fn();
const service = new PrivacyService(prisma, { record: auditRecord } as unknown as AuditService);

const user: AuthUser = { sub: 'user-1', role: 'CLIENT', phone: '+251911123456' };
const PASSWORD = 'CorrectHorse9!';
let passwordHash: string;

const activeUser = {
  id: 'user-1',
  phone: '+251911123456',
  deletedAt: null as Date | null,
  passwordHash: null as string | null,
};

beforeAll(async () => {
  passwordHash = await hash(PASSWORD);
});

beforeEach(() => {
  for (const mock of [
    userFindUnique,
    businessCount,
    transactionRunner,
    auditRecord,
    ...Object.values(tx).flatMap((delegate) =>
      typeof delegate === 'function' ? [delegate] : Object.values(delegate),
    ),
  ]) {
    (mock as ReturnType<typeof vi.fn>).mockReset();
  }

  userFindUnique.mockResolvedValue(activeUser);
  businessCount.mockResolvedValue(0);
  transactionRunner.mockImplementation(async (fn: (client: typeof tx) => unknown) => fn(tx));
  tx.user.update.mockResolvedValue({});
});

describe('PrivacyService.deleteAccount', () => {
  it('anonymizes the row, revokes sessions and scrubs the phone from audit metadata', async () => {
    await expect(
      service.deleteAccount(user, { confirmation: 'DELETE' }),
    ).resolves.toEqual({ deleted: true });

    expect(tx.deviceToken.deleteMany).toHaveBeenCalledWith({ where: { userId: 'user-1' } });
    expect(tx.refreshToken.deleteMany).toHaveBeenCalledWith({ where: { userId: 'user-1' } });
    expect(tx.notification.deleteMany).toHaveBeenCalledWith({ where: { userId: 'user-1' } });
    expect(tx.incomeExpenseAccount.deleteMany).toHaveBeenCalledWith({
      where: { ownerUserId: 'user-1', scope: 'PERSONAL' },
    });

    expect(tx.user.update).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      data: expect.objectContaining({
        phone: 'deleted:user-1',
        email: null,
        fullName: null,
        bio: null,
        avatarUrl: null,
        passwordHash: null,
        status: 'DELETED',
        deletedAt: expect.any(Date),
      }),
    });

    // The raw SQL is parameterized (the id is a bound value, not concatenated).
    expect(tx.$executeRaw).toHaveBeenCalledWith(
      expect.arrayContaining([expect.stringContaining("metadata - 'phone'")]),
      'user-1',
    );

    expect(auditRecord).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'account.deleted', actorId: 'user-1' }),
    );
  });

  it('requires the password for password accounts', async () => {
    userFindUnique.mockResolvedValue({ ...activeUser, passwordHash });

    await expectApiError(
      () => service.deleteAccount(user, { confirmation: 'DELETE' }),
      401,
      'INVALID_CREDENTIALS',
    );
    expect(transactionRunner).not.toHaveBeenCalled();

    await expectApiError(
      () => service.deleteAccount(user, { confirmation: 'DELETE', password: 'wrong' }),
      401,
      'INVALID_CREDENTIALS',
    );
  });

  it('accepts the correct password', async () => {
    userFindUnique.mockResolvedValue({ ...activeUser, passwordHash });

    await expect(
      service.deleteAccount(user, { confirmation: 'DELETE', password: PASSWORD }),
    ).resolves.toEqual({ deleted: true });
  });

  it('refuses to delete an owner who still has a business', async () => {
    businessCount.mockResolvedValue(1);

    await expectApiError(
      () => service.deleteAccount(user, { confirmation: 'DELETE' }),
      409,
      'TRANSFER_BUSINESS_FIRST',
    );
    expect(transactionRunner).not.toHaveBeenCalled();
  });

  it('is idempotent-safe: an already deleted account is a 404', async () => {
    userFindUnique.mockResolvedValue({ ...activeUser, deletedAt: new Date() });

    await expectApiError(
      () => service.deleteAccount(user, { confirmation: 'DELETE' }),
      404,
      'USER_NOT_FOUND',
    );
  });
});
