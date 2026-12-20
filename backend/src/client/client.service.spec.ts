import 'reflect-metadata';
import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import type { AuditService } from '../audit/audit.service.js';
import type { AuthUser } from '../common/auth.types.js';
import { expectApiError } from '../common/testing/expect-api-error.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { ClientService } from './client.service.js';
import { UpdateProfileInput } from './dto/client.input.js';

vi.mock('../uploads.js', () => ({
  deleteUploadedFile: vi.fn().mockResolvedValue(undefined),
}));

import { deleteUploadedFile } from '../uploads.js';

const userFindUnique = vi.fn();
const userUpdate = vi.fn();
const auditRecord = vi.fn();

const service = new ClientService(
  { user: { findUnique: userFindUnique, update: userUpdate } } as unknown as PrismaService,
  { record: auditRecord } as unknown as AuditService,
);

const user: AuthUser = { sub: 'client-1', role: 'CLIENT', phone: '+251911000001' };

const baseRow = {
  id: 'client-1',
  phone: '+251911000001',
  email: null as string | null,
  fullName: null as string | null,
  bio: null as string | null,
  avatarUrl: null as string | null,
  role: 'CLIENT' as const,
  status: 'ACTIVE' as const,
  language: 'EN' as const,
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('ClientService.updateProfile', () => {
  it('updates fullName, email, and bio and audits field names only (never values)', async () => {
    userUpdate.mockResolvedValue({
      ...baseRow,
      fullName: 'Abebe',
      email: 'abebe@example.com',
      bio: 'Coffee lover',
    });

    const result = await service.updateProfile(user, {
      fullName: 'Abebe',
      email: 'abebe@example.com',
      bio: 'Coffee lover',
    });

    expect(result).toMatchObject({
      fullName: 'Abebe',
      email: 'abebe@example.com',
      bio: 'Coffee lover',
    });
    expect(auditRecord).toHaveBeenCalledWith({
      actorId: 'client-1',
      action: 'user.profile_updated',
      entity: 'user',
      entityId: 'client-1',
      metadata: { fields: ['fullName', 'email', 'bio'] },
    });
  });

  it('rejects duplicate email with 409 EMAIL_ALREADY_REGISTERED', async () => {
    userUpdate.mockRejectedValue({ code: 'P2002' });

    await expectApiError(
      () => service.updateProfile(user, { email: 'taken@example.com' }),
      409,
      'EMAIL_ALREADY_REGISTERED',
    );
  });

  it('validates UpdateProfileInput length limits and empty email = null', async () => {
    const valid = plainToInstance(UpdateProfileInput, {
      fullName: '  Abebe  ',
      email: '  ',
      bio: '  Hello  ',
    });
    expect(valid.fullName).toBe('Abebe');
    expect(valid.email).toBeNull();
    expect(valid.bio).toBe('Hello');
    expect(await validate(valid)).toHaveLength(0);

    const tooLongBio = plainToInstance(UpdateProfileInput, {
      bio: 'a'.repeat(161),
    });
    expect((await validate(tooLongBio)).length).toBeGreaterThan(0);

    const invalidEmail = plainToInstance(UpdateProfileInput, {
      email: 'not-an-email',
    });
    expect((await validate(invalidEmail)).length).toBeGreaterThan(0);
  });
});

describe('ClientService avatar', () => {
  it('replaces avatar and deletes the previous file from disk', async () => {
    userFindUnique.mockResolvedValue({ avatarUrl: '/uploads/old-avatar.jpg' });
    userUpdate.mockResolvedValue({ ...baseRow, avatarUrl: '/uploads/new-avatar.jpg' });

    const result = await service.setAvatar(user, '/uploads/new-avatar.jpg');

    expect(result.avatarUrl).toBe('/uploads/new-avatar.jpg');
    expect(deleteUploadedFile).toHaveBeenCalledWith('/uploads/old-avatar.jpg');
    expect(auditRecord).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'user.avatar_updated' }),
    );
  });

  it('deletes avatar file and clears avatarUrl', async () => {
    userFindUnique.mockResolvedValue({ avatarUrl: '/uploads/old-avatar.jpg' });
    userUpdate.mockResolvedValue({ ...baseRow, avatarUrl: null });

    const result = await service.deleteAvatar(user);

    expect(result.avatarUrl).toBeNull();
    expect(deleteUploadedFile).toHaveBeenCalledWith('/uploads/old-avatar.jpg');
    expect(auditRecord).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'user.avatar_deleted' }),
    );
  });
});
