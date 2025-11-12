import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

/**
 * Webhook Event Schema
 * Lưu trữ tất cả webhook events từ các đối tác
 * Schema linh hoạt để có thể scale cho nhiều đối tác với format khác nhau
 */
@Schema({ timestamps: true, collection: 'webhook_events' })
export class WebhookEvent extends Document {
  @Prop({ required: true, index: true })
  partnerId: string; // ID của đối tác (có thể là orgId hoặc partner identifier)

  @Prop({ required: true, index: true })
  eventId: string; // Unique event ID từ đối tác

  @Prop({ required: true, index: true })
  entityId: string; // Entity ID (orderId, transactionId, etc.)

  @Prop({ required: true, index: true })
  entityType: string; // Loại entity: order, transaction, payment, etc.

  @Prop({ required: true, index: true })
  status: string; // Status: initiated, fund_settled, fund_failed, etc.

  @Prop({ type: Object, required: true })
  rawData: Record<string, any>; // Lưu toàn bộ raw data từ đối tác (flexible)

  @Prop({ type: Object, default: {} })
  order?: Record<string, any>; // Order data (nếu có)

  @Prop({ type: Object, default: {} })
  user?: Record<string, any>; // User data (nếu có)

  @Prop({ type: Object, default: {} })
  partnerContext?: Record<string, any>; // Partner context data (nếu có)

  @Prop({ default: Date.now })
  receivedAt: Date; // Thời gian nhận webhook

  @Prop({ default: false })
  processed: boolean; // Đã xử lý chưa

  @Prop({ type: Date })
  processedAt?: Date; // Thời gian xử lý

  @Prop({ type: String })
  processingError?: string; // Lỗi nếu có khi xử lý

  @Prop({ type: Object, default: {} })
  metadata?: Record<string, any>; // Metadata bổ sung
}

export const WebhookEventSchema = SchemaFactory.createForClass(WebhookEvent);

// Indexes để tối ưu query
WebhookEventSchema.index({ partnerId: 1, eventId: 1 }, { unique: true });
WebhookEventSchema.index({ entityId: 1, status: 1 });
WebhookEventSchema.index({ receivedAt: -1 });
WebhookEventSchema.index({ processed: 1, receivedAt: 1 });
