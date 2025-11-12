import { IsString, IsNotEmpty, IsObject, IsOptional } from 'class-validator';

/**
 * DTO cho webhook event từ đối tác
 * Flexible để có thể nhận nhiều format khác nhau từ các đối tác
 *
 * Các field required: entityId, entityType, eventId, status
 * Các field optional: orgId (hoặc partnerId), order, user, partnerContext
 * Cho phép các field khác để scale cho nhiều đối tác
 */
export class WebhookEventDto {
  @IsString()
  @IsNotEmpty()
  entityId: string;

  @IsString()
  @IsNotEmpty()
  entityType: string;

  @IsString()
  @IsNotEmpty()
  eventId: string;

  // orgId hoặc partnerId (tùy đối tác)
  @IsString()
  @IsOptional()
  orgId?: string;

  @IsString()
  @IsOptional()
  partnerId?: string;

  @IsString()
  @IsNotEmpty()
  status: string;

  @IsObject()
  @IsOptional()
  order?: Record<string, any>;

  @IsObject()
  @IsOptional()
  user?: Record<string, any>;

  @IsObject()
  @IsOptional()
  partnerContext?: Record<string, any>;

  // Cho phép các field khác (flexible cho nhiều đối tác)
  [key: string]: any;
}
