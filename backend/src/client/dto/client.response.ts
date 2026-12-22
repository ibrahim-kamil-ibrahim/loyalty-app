import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type {
  BusinessStatus,
  Notification,
  RedemptionStatus,
  TransactionType,
} from '../../generated/prisma/client.js';

export class ClientWalletResponse {
  @ApiProperty() businessId!: string;
  @ApiProperty() businessName!: string;
  @ApiProperty({ example: 30 }) balance!: number;
  @ApiPropertyOptional({ nullable: true, example: 'HH-AA001' }) customerCode!: string | null;
  @ApiProperty() joinedAt!: string;
  @ApiProperty({
    example: true,
    description: 'True when redeeming is unlocked for this wallet (or no threshold is set).',
  })
  activated!: boolean;
  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    example: 200,
    description: 'Coins required to unlock redeeming at this business; null = no threshold.',
  })
  threshold!: number | null;
  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    example: 0,
    description: 'Coins still needed to unlock redeeming (0 once active; null when no threshold).',
  })
  coinsToActivate!: number | null;
}

export class ClientServiceResponse {
  @ApiProperty() id!: string;
  @ApiProperty() businessId!: string;
  @ApiProperty() name!: string;
  @ApiPropertyOptional({ nullable: true }) description!: string | null;
  @ApiProperty() priceCoins!: number;
  @ApiPropertyOptional({ nullable: true }) stock!: number | null;
  @ApiPropertyOptional({ nullable: true }) imageUrl!: string | null;
}

export class ClientRedemptionResponse {
  @ApiProperty() id!: string;
  @ApiProperty() businessId!: string;
  @ApiProperty() businessName!: string;
  @ApiProperty() serviceId!: string;
  @ApiProperty() serviceName!: string;
  @ApiProperty() code!: string;
  @ApiProperty({ enum: ['PENDING', 'USED', 'EXPIRED', 'CANCELLED'] }) status!: RedemptionStatus;
  @ApiProperty() priceCoins!: number;
  @ApiProperty() expiresAt!: string;
  @ApiPropertyOptional({ nullable: true }) usedAt!: string | null;
  @ApiProperty() createdAt!: string;
}

export class ClientTransactionResponse {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: ['EARN', 'REDEEM', 'ADJUST', 'EXPIRE'] }) type!: TransactionType;
  @ApiProperty() businessId!: string;
  @ApiProperty() businessName!: string;
  @ApiProperty({ example: 20 }) coins!: number;
  @ApiPropertyOptional({ nullable: true }) amountEtb!: string | null;
  @ApiProperty() createdAt!: string;
}

export class NotificationResponse {
  @ApiProperty() id!: string;
  @ApiProperty() title!: string;
  @ApiProperty() body!: string;
  @ApiProperty() read!: boolean;
  @ApiProperty() createdAt!: string;
}

export function toNotificationResponse(notification: Notification): NotificationResponse {
  return {
    id: notification.id,
    title: notification.title,
    body: notification.body,
    read: notification.read,
    createdAt: notification.createdAt.toISOString(),
  };
}

export class JoinedBusinessResponse {
  @ApiProperty() businessId!: string;
  @ApiProperty() businessName!: string;
  @ApiProperty({ enum: ['PENDING', 'ACTIVE', 'SUSPENDED'] }) businessStatus!: BusinessStatus;
  @ApiProperty() balance!: number;
  @ApiPropertyOptional({ nullable: true, example: 'HH-AA001' }) customerCode!: string | null;
  @ApiProperty() joinedAt!: string;
}
