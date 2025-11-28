import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  MasterFundConfig,
  MasterFundConfigDocument,
} from '../schemas/master-fund-config.schema';

@Injectable()
export class MasterFundConfigService {
  private readonly logger = new Logger(MasterFundConfigService.name);

  constructor(
    @InjectModel(MasterFundConfig.name)
    private configModel: Model<MasterFundConfigDocument>,
  ) {}

  /**
   * Lấy reserve amount (mặc định 170)
   */
  async getReserveAmount(): Promise<number> {
    try {
      const config = await this.configModel.findOne({ configKey: 'default' });
      return config?.reserveAmount ?? 170; // Default 170
    } catch (error) {
      this.logger.error('Error getting reserve amount:', error);
      return 170; // Fallback to default
    }
  }

  /**
   * Lấy credit và debit
   */
  async getCreditDebit(): Promise<{ credit: number; debit: number }> {
    try {
      const config = await this.configModel.findOne({ configKey: 'default' });
      return {
        credit: config?.credit ?? 0,
        debit: config?.debit ?? 0,
      };
    } catch (error) {
      this.logger.error('Error getting credit/debit:', error);
      return { credit: 0, debit: 0 };
    }
  }

  /**
   * Cập nhật credit
   */
  async updateCredit(
    credit: number,
    updatedBy?: string,
  ): Promise<MasterFundConfig> {
    try {
      const config = await this.configModel.findOneAndUpdate(
        { configKey: 'default' },
        {
          credit,
          updatedBy: new Date(),
          updatedByUser: updatedBy,
        },
        { upsert: true, new: true },
      );

      this.logger.log(`Credit updated to ${credit} by ${updatedBy}`);
      return config;
    } catch (error) {
      this.logger.error('Error updating credit:', error);
      throw error;
    }
  }

  /**
   * Cập nhật debit
   */
  async updateDebit(
    debit: number,
    updatedBy?: string,
  ): Promise<MasterFundConfig> {
    try {
      const config = await this.configModel.findOneAndUpdate(
        { configKey: 'default' },
        {
          debit,
          updatedBy: new Date(),
          updatedByUser: updatedBy,
        },
        { upsert: true, new: true },
      );

      this.logger.log(`Debit updated to ${debit} by ${updatedBy}`);
      return config;
    } catch (error) {
      this.logger.error('Error updating debit:', error);
      throw error;
    }
  }

  /**
   * Reset credit và debit về 0
   */
  async resetCreditDebit(updatedBy?: string): Promise<MasterFundConfig> {
    try {
      const config = await this.configModel.findOneAndUpdate(
        { configKey: 'default' },
        {
          credit: 0,
          debit: 0,
          updatedBy: new Date(),
          updatedByUser: updatedBy,
        },
        { upsert: true, new: true },
      );

      this.logger.log(`Credit and debit reset by ${updatedBy}`);
      return config;
    } catch (error) {
      this.logger.error('Error resetting credit/debit:', error);
      throw error;
    }
  }

  /**
   * Cập nhật reserve amount
   */
  async updateReserveAmount(
    amount: number,
    updatedBy?: string,
  ): Promise<MasterFundConfig> {
    try {
      const config = await this.configModel.findOneAndUpdate(
        { configKey: 'default' },
        {
          reserveAmount: amount,
          updatedBy: new Date(),
          updatedByUser: updatedBy,
        },
        { upsert: true, new: true },
      );

      this.logger.log(`Reserve amount updated to ${amount} by ${updatedBy}`);
      return config;
    } catch (error) {
      this.logger.error('Error updating reserve amount:', error);
      throw error;
    }
  }

  /**
   * Lấy toàn bộ config
   */
  async getConfig(): Promise<MasterFundConfig | null> {
    try {
      return await this.configModel.findOne({ configKey: 'default' });
    } catch (error) {
      this.logger.error('Error getting config:', error);
      return null;
    }
  }

  /**
   * Khởi tạo config mặc định nếu chưa có
   */
  async initializeDefaultConfig(): Promise<void> {
    try {
      const existing = await this.configModel.findOne({ configKey: 'default' });
      if (!existing) {
        await this.configModel.create({
          configKey: 'default',
          reserveAmount: 170,
          credit: 0,
          debit: 0,
          currency: 'USDT',
          description: 'Default Master Fund reserve amount',
        });
        this.logger.log('Default Master Fund config initialized');
      } else {
        // Cập nhật credit và debit nếu chưa có (cho các config cũ)
        if (existing.credit === undefined || existing.debit === undefined) {
          await this.configModel.updateOne(
            { configKey: 'default' },
            {
              $set: {
                credit: existing.credit ?? 0,
                debit: existing.debit ?? 0,
              },
            },
          );
          this.logger.log('Updated existing config with credit/debit fields');
        }
      }
    } catch (error) {
      this.logger.error('Error initializing default config:', error);
    }
  }
}
