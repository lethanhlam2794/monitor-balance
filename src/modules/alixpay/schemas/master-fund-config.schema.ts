import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

/**
 * Master Fund Config Schema
 * Lưu cấu hình cho Master Fund (threshold, reserve amount, etc.)
 */
export type MasterFundConfigDocument = MasterFundConfig & Document;

@Schema({ timestamps: true, collection: 'master_fund_configs' })
export class MasterFundConfig {
  @Prop({ required: true, unique: true, default: 'default' })
  configKey: string; // Key để identify config (mặc định: 'default')

  @Prop({ required: true, default: 0, type: Number })
  reserveAmount: number; // Số tiền dự trữ (mặc định 170 USDT)

  @Prop({ type: Number, default: 0 })
  credit: number; // Số tiền cộng vào available (admin điều chỉnh)

  @Prop({ type: Number, default: 0 })
  debit: number; // Số tiền trừ từ available (admin điều chỉnh)

  @Prop({ type: String, default: 'USDT' })
  currency: string; // Đồng tiền

  @Prop({ type: String })
  description?: string; // Mô tả config

  @Prop({ type: Date })
  updatedBy?: Date; // Thời gian cập nhật

  @Prop({ type: String })
  updatedByUser?: string; // User cập nhật (telegramId hoặc username)
}

export const MasterFundConfigSchema =
  SchemaFactory.createForClass(MasterFundConfig);

// Tạo index
MasterFundConfigSchema.index({ configKey: 1 });
