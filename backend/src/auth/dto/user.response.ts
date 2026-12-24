import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { Role, UserStatus, Language } from '../../generated/prisma/client.js';

/** Structural profile — what a `UserResponse` exposes, minus the class. */
export type UserProfile = {
  id: string;
  phone: string;
  email: string | null;
  fullName: string | null;
  bio: string | null;
  avatarUrl: string | null;
  role: Role;
  status: UserStatus;
  language: Language;
  createdAt: string;
};

/** Public projection of a user. Never exposes `passwordHash`. */
export class UserResponse implements UserProfile {
  @ApiProperty() id!: string;
  @ApiProperty({ example: '+251911123456' }) phone!: string;
  @ApiPropertyOptional({ nullable: true }) email!: string | null;
  @ApiPropertyOptional({ nullable: true, example: 'Selam Tesfaye' }) fullName!: string | null;
  @ApiPropertyOptional({ nullable: true }) bio!: string | null;
  @ApiPropertyOptional({ nullable: true }) avatarUrl!: string | null;
  @ApiProperty({ enum: ['CLIENT', 'STAFF', 'OWNER', 'SUPER_ADMIN'] }) role!: Role;
  @ApiProperty({ enum: ['ACTIVE', 'SUSPENDED'] }) status!: UserStatus;
  @ApiProperty({ enum: ['EN', 'AM', 'OM', 'SO'] }) language!: Language;
  @ApiProperty() createdAt!: string;
}

export class OwnedBusinessRef {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ enum: ['PENDING', 'ACTIVE', 'SUSPENDED'] }) status!: string;
}

/** GET /me — the caller's profile plus the businesses they are bound to. */
export class MeResponse extends UserResponse {
  @ApiProperty({ type: [OwnedBusinessRef], description: 'Businesses owned by this user.' })
  ownedBusinesses!: OwnedBusinessRef[];

  @ApiPropertyOptional({
    nullable: true,
    description: 'Business on the staff row; null unless the user is staff.',
  })
  staffBusinessId!: string | null;
}

/** Map a Prisma user row onto the public projection. */
export function toUserResponse(user: {
  id: string;
  phone: string;
  email: string | null;
  fullName?: string | null;
  bio?: string | null;
  avatarUrl?: string | null;
  role: Role;
  status: UserStatus;
  language: Language;
  createdAt: Date;
}): UserProfile {
  return {
    id: user.id,
    phone: user.phone,
    email: user.email,
    fullName: user.fullName ?? null,
    bio: user.bio ?? null,
    avatarUrl: user.avatarUrl ?? null,
    role: user.role,
    status: user.status,
    language: user.language,
    createdAt: user.createdAt.toISOString(),
  };
}
