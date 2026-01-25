// Import các thư viện cần thiết
import { Injectable, Logger } from '@nestjs/common';
import TelegramBot from 'node-telegram-bot-api';
import { KeyboardBuilder, Partner } from '@shared/keyboard-builder';
import { PartnerControllerService } from '../../balance-bsc/controllers/partner.controller';

// Constants
const MAX_THRESHOLD = 1000000;

/**
 * Service chứa các helper methods cho bot
 * Keyboards, validation, parsing
 */
@Injectable()
export class BotHelpersService {
  private readonly logger = new Logger(BotHelpersService.name);

  constructor(private partnerControllerService: PartnerControllerService) {}

  /**
   * Tạo keyboard để chọn partner
   */
  async createPartnerSelectionKeyboard(): Promise<TelegramBot.InlineKeyboardMarkup> {
    try {
      // Get partners from database
      const partners = await this.partnerControllerService.getAllPartners();

      // Convert to Partner interface
      const partnerList: Partner[] = partners.map((p) => ({
        name: p.name,
        displayName: p.displayName,
        walletAddress: p.walletAddress,
      }));

      return KeyboardBuilder.buildPartnerSelectionKeyboard(partnerList);
    } catch (error) {
      this.logger.error('Error creating partner selection keyboard:', error);
      // Fallback to default buttons
      return KeyboardBuilder.buildPartnerSelectionKeyboard([]);
    }
  }

  /**
   * Tạo keyboard cho threshold buy card
   */
  createBuyCardThresholdKeyboard(): TelegramBot.InlineKeyboardMarkup {
    return KeyboardBuilder.buildBuyCardThresholdKeyboard();
  }

  /**
   * Tạo keyboard cho threshold master fund
   */
  createMasterFundThresholdKeyboard(): TelegramBot.InlineKeyboardMarkup {
    return KeyboardBuilder.buildMasterFundThresholdKeyboard();
  }

  /**
   * Tạo keyboard cho interval selection
   */
  createIntervalKeyboard(): TelegramBot.InlineKeyboardMarkup {
    return KeyboardBuilder.buildMasterFundIntervalKeyboard();
  }

  /**
   * Tạo keyboard cho partner list
   */
  createPartnerListKeyboard(partners: any[]): TelegramBot.InlineKeyboardMarkup {
    const partnerList: Partner[] = partners.map((p) => ({
      name: p.name,
      displayName: p.displayName,
      walletAddress: p.walletAddress,
    }));

    return KeyboardBuilder.buildPartnerSelectionKeyboard(partnerList);
  }

  /**
   * Validate threshold
   */
  validateThreshold(threshold: number): string | null {
    if (isNaN(threshold) || threshold <= 0) {
      return '❌ Số không hợp lệ! Vui lòng nhập một số dương \\(ví dụ: 1500\\)';
    }
    if (threshold > MAX_THRESHOLD) {
      return '❌ Ngưỡng quá lớn! Vui lòng nhập số nhỏ hơn 1,000,000 USDT';
    }
    return null;
  }

  /**
   * Parse threshold input
   */
  parseThresholdInput(input: string): number {
    return parseFloat(input.replace(/[^\d.]/g, ''));
  }
}
