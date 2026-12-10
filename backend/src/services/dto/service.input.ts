import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsInt, IsOptional, IsString, IsUrl, Length, MaxLength, Min } from 'class-validator';
import { ServiceStatus } from '../../generated/prisma/client.js';

/** POST /businesses/:businessId/services */
export class CreateServiceInput {
  @ApiProperty({ example: 'Standard Room Night' })
  @IsString()
  @Length(2, 160)
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2_000)
  description?: string;

  @ApiProperty({ example: 25, description: 'Price in coins (integer).' })
  @IsInt()
  @Min(1)
  priceCoins!: number;

  @ApiPropertyOptional({ type: Number, example: 20, description: 'Omit or null for unlimited stock.' })
  @IsOptional()
  @IsInt()
  @Min(0)
  stock?: number | null;

  @ApiPropertyOptional({ example: 'https://cdn.example.com/room.png' })
  @IsOptional()
  @IsUrl()
  imageUrl?: string;

  @ApiPropertyOptional({ enum: ServiceStatus, default: ServiceStatus.ACTIVE })
  @IsOptional()
  @IsEnum(ServiceStatus)
  status?: ServiceStatus;
}

/** PATCH /businesses/:businessId/services/:serviceId */
export class UpdateServiceInput {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Length(2, 160)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2_000)
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  priceCoins?: number;

  @ApiPropertyOptional({ type: Number, nullable: true, description: 'null = unlimited stock.' })
  @IsOptional()
  @IsInt()
  @Min(0)
  stock?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUrl()
  imageUrl?: string;

  @ApiPropertyOptional({ enum: ServiceStatus })
  @IsOptional()
  @IsEnum(ServiceStatus)
  status?: ServiceStatus;
}
