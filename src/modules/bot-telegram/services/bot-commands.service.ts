// Import các thư viện cần thiết
import { Injectable, Logger, Inject, forwardRef } from '@nestjs/common';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import type { Cache } from 'cache-manager';
import TelegramBot from 'node-telegram-bot-api';

// Import services
import { AuthService } from '../../auth/auth.service';
import { BuyCardControllerService } from '../../balance-bsc/controllers/buy-card.controller';
import { AlixpayControllerService } from '../../alixpay/controllers/alixpay.controller';
import { TransfiHoldstationControllerService } from '../../transfi-holdstation/controllers/transfi-holdstation.controller';
import { MasterFundMonitoringService } from '../../cron/services/master-fund-monitoring.service';
import { MessageBuilder } from '@shared/message_builder';
import { KeyboardBuilder } from '@shared/keyboard-builder';
import {
  getMessage,
  BotMessages,
} from '@shared/enums/bot-messages.enum';
import { UserRole, ROLE_DESCRIPTIONS } from '../../auth/enums/user-role.enum';
import { BotCoreService } from './bot-core.service';
import { BotHelpersService } from './bot-helpers.service';

// Constants
const CACHE_TIMEOUT = 5 * 60 * 1000; // 5 minutes

/**
 * Service xử lý các commands của bot
 */
@Injectable()
export class BotCommandsService {
  private readonly logger = new Logger(BotCommandsService.name);

  constructor(
    private authService: AuthService,
    private buyCardControllerService: BuyCardControllerService,
    private alixpayControllerService: AlixpayControllerService,
    private transfiHoldstationControllerService: TransfiHoldstationControllerService,
    @Inject(forwardRef(() => MasterFundMonitoringService))
    private masterFundMonitoringService: MasterFundMonitoringService,
    @Inject(CACHE_MANAGER) private cacheManager: Cache,
    private botCoreService: BotCoreService,
    private botHelpersService: BotHelpersService,
  ) {}

  /**
   * Xử lý command /start
   */
  async handleStartCommand(
    chatId: number,
    userId: number,
  ): Promise<void> {
    await this.botCoreService.sendMessage(
      chatId,
      getMessage(BotMessages.WELCOME),
    );
  }

  /**
   * Xử lý command /help - hiển thị help dựa trên role
   */
  async handleHelpCommand(
    chatId: number,
    userId: number,
  ): Promise<void> {
    const user = await this.authService.findByTelegramId(userId);

    if (!user) {
      await this.botCoreService.sendMessage(
        chatId,
        getMessage(BotMessages.ERROR_USER_NOT_FOUND),
      );
      return;
    }

    const hasAdvanced = await this.authService.hasPermission(
      userId,
      UserRole.ADVANCED_USER,
    );
    const hasAdmin = await this.authService.hasPermission(
      userId,
      UserRole.ADMIN,
    );
    const hasDev = await this.authService.hasPermission(userId, UserRole.DEV);

    const helpMessage = MessageBuilder.buildHelpMessage(
      ROLE_DESCRIPTIONS[user.role],
      hasAdvanced,
      hasAdmin,
      hasDev,
    );

    await this.botCoreService.sendMessage(chatId, helpMessage);
  }

  /**
   * Xử lý command /profile
   */
  async handleProfileCommand(
    chatId: number,
    userId: number,
  ): Promise<void> {
    const user = await this.authService.findByTelegramId(userId);

    if (!user) {
      await this.botCoreService.sendMessage(
        chatId,
        getMessage(BotMessages.ERROR_USER_NOT_FOUND),
      );
      return;
    }

    const profileMessage = MessageBuilder.buildProfileMessage(
      user.telegramId,
      user.firstName || '',
      user.lastName || '',
      user.username || '',
      user.languageCode || '',
      ROLE_DESCRIPTIONS[user.role],
      user.createdAt,
      user.lastActiveAt,
      user.isActive,
    );

    await this.botCoreService.sendMessage(chatId, profileMessage);
  }

  /**
   * Xử lý command /admin
   */
  async handleAdminCommand(
    chatId: number,
    userId: number,
  ): Promise<void> {
    const hasPermission = await this.authService.hasPermission(
      userId,
      UserRole.ADMIN,
    );

    if (!hasPermission) {
      await this.botCoreService.sendMessage(
        chatId,
        getMessage(BotMessages.ERROR_NO_PERMISSION),
      );
      return;
    }

    await this.botCoreService.sendMessage(
      chatId,
      getMessage(BotMessages.ADMIN_PANEL),
    );
  }

  /**
   * Xử lý command /stats
   */
  async handleStatsCommand(
    chatId: number,
    userId: number,
  ): Promise<void> {
    const hasPermission = await this.authService.hasPermission(
      userId,
      UserRole.ADMIN,
    );

    if (!hasPermission) {
      await this.botCoreService.sendMessage(
        chatId,
        getMessage(BotMessages.ERROR_NO_PERMISSION),
      );
      return;
    }

    const stats = await this.authService.getUserStats();

    const statsMessage = MessageBuilder.buildStatsMessage(
      stats.total,
      stats.activeToday,
      stats.byRole[UserRole.DEV],
      stats.byRole[UserRole.ADMIN],
      stats.byRole[UserRole.ADVANCED_USER],
      stats.byRole[UserRole.USER],
    );

    await this.botCoreService.sendMessage(chatId, statsMessage);
  }

  /**
   * Xử lý command /view_buycard
   */
  async handleViewBuyCardCommand(
    chatId: number,
    userId: number,
  ): Promise<void> {
    try {
      await this.botCoreService.sendMessage(
        chatId,
        getMessage(BotMessages.BUY_CARD_LOADING),
      );

      // Lấy thông tin user để xác định role
      const user = await this.authService.findByTelegramId(userId);
      const userRole = user?.role;

      const result =
        await this.buyCardControllerService.handleViewBuyCardCommand(userRole);

      if (result.success) {
        this.logger.log(`Keyboard: ${JSON.stringify(result.keyboard)}`);
        await this.botCoreService.sendMessageWithKeyboard(
          chatId,
          result.message,
          result.keyboard,
        );
      } else {
        await this.botCoreService.sendMessage(chatId, result.message);
      }
    } catch (error) {
      this.logger.error('Error in handleViewBuyCardCommand:', error);
      await this.botCoreService.sendMessage(
        chatId,
        getMessage(BotMessages.ERROR_BALANCE_CHECK_FAILED),
      );
    }
  }

  /**
   * Xử lý command /monitor_buy_card - Đặt lịch nhắc kiểm tra balance
   * Hiển thị inline keyboard để chọn ngưỡng
   */
  async handleMonitorBuyCardCommand(
    chatId: number,
    userId: number,
    commandText?: string,
  ): Promise<void> {
    try {
      const user = await this.authService.findByTelegramId(userId);
      if (!user) {
        await this.botCoreService.sendMessage(
          chatId,
          getMessage(BotMessages.ERROR_USER_NOT_FOUND),
        );
        return;
      }

      const message = `🔔 *Đặt thông báo vượt ngưỡng*

Chọn partner và ngưỡng cảnh báo:

Bot sẽ gửi thông báo khi số dư của đối tác xuống dưới ngưỡng đã chọn\\.`;

      const keyboard = await this.botHelpersService.createPartnerSelectionKeyboard();
      await this.botCoreService.sendMessageWithKeyboard(chatId, message, keyboard);
    } catch (error) {
      this.logger.error('Error in handleMonitorBuyCardCommand:', error);
      await this.botCoreService.sendMessage(
        chatId,
        getMessage(BotMessages.ERROR_GENERAL),
      );
    }
  }

  /**
   * Xử lý command /masterfund_vinachain
   */
  async handleAlixpayCommand(
    chatId: number,
    userId: number,
    commandText?: string,
  ): Promise<void> {
    try {
      const user = await this.authService.findByTelegramId(userId);
      if (!user) {
        await this.botCoreService.sendMessage(
          chatId,
          getMessage(BotMessages.ERROR_USER_NOT_FOUND),
        );
        return;
      }

      // Gửi loading message
      const loadingMsg = await this.botCoreService.sendMessage(
        chatId,
        'Đang tải thông tin quỹ đối ứng quốc tế...',
      );

      const result = await this.alixpayControllerService.handleAlixpayCommand(
        chatId,
        userId,
        commandText,
      );

      if (result.success) {
        // Merge keyboard với nút /help trước khi edit message
        const keyboardWithHelp = KeyboardBuilder.mergeKeyboardWithHelp(
          result.keyboard,
        );

        // Edit loading message với kết quả và keyboard
        const bot = this.botCoreService.getBot();
        await bot.editMessageText(result.message, {
          chat_id: chatId,
          message_id: loadingMsg.message_id,
          parse_mode: 'MarkdownV2',
          reply_markup: keyboardWithHelp,
        });
      } else {
        await this.botCoreService.sendMessage(chatId, result.message);
      }
    } catch (error) {
      this.logger.error('Error in handleAlixpayCommand:', error);
      await this.botCoreService.sendMessage(
        chatId,
        getMessage(BotMessages.ERROR_GENERAL),
      );
    }
  }

  /**
   * Xử lý command /masterfund_transfi
   */
  async handleTransfiHoldstationCommand(
    chatId: number,
    userId: number,
  ): Promise<void> {
    try {
      const user = await this.authService.findByTelegramId(userId);
      if (!user) {
        await this.botCoreService.sendMessage(
          chatId,
          getMessage(BotMessages.ERROR_USER_NOT_FOUND),
        );
        return;
      }

      const result =
        await this.transfiHoldstationControllerService.handleTransfiHoldstationCommand(
          chatId,
          userId,
        );

      if (result.success) {
        await this.botCoreService.sendMessageWithKeyboard(
          chatId,
          result.message,
          result.keyboard,
        );
      } else {
        await this.botCoreService.sendMessage(chatId, result.message);
      }
    } catch (error) {
      this.logger.error('Error in handleTransfiHoldstationCommand:', error);
      await this.botCoreService.sendMessage(
        chatId,
        getMessage(BotMessages.ERROR_GENERAL),
      );
    }
  }

  /**
   * Xử lý command /monitor_master_fund - Hiển thị inline keyboard để chọn ngưỡng
   */
  async handleMonitorMasterFundCommand(
    chatId: number,
    userId: number,
    commandText?: string,
  ): Promise<void> {
    try {
      const user = await this.authService.findByTelegramId(userId);
      if (!user) {
        await this.botCoreService.sendMessage(
          chatId,
          getMessage(BotMessages.ERROR_USER_NOT_FOUND),
        );
        return;
      }

      const message = `🔔 *Đặt thông báo vượt ngưỡng khi*

Chọn ngưỡng cảnh báo cho quỹ đối ứng quốc tế:

Bot sẽ gửi thông báo khi số dư quỹ đối ứng quốc tế xuống dưới ngưỡng đã chọn\\.`;

      await this.botCoreService.sendMessageWithKeyboard(
        chatId,
        message,
        this.botHelpersService.createMasterFundThresholdKeyboard(),
      );
    } catch (error) {
      this.logger.error('Error in handleMonitorMasterFundCommand:', error);
      await this.botCoreService.sendMessage(
        chatId,
        getMessage(BotMessages.ERROR_GENERAL),
      );
    }
  }

  /**
   * Xử lý command /off_monitor_buy_card - Tắt nhắc nhở kiểm tra balance
   */
  async handleOffMonitorBuyCardCommand(
    chatId: number,
    userId: number,
  ): Promise<void> {
    try {
      const user = await this.authService.findByTelegramId(userId);
      if (!user) {
        await this.botCoreService.sendMessage(
          chatId,
          getMessage(BotMessages.ERROR_USER_NOT_FOUND),
        );
        return;
      }

      // Gọi service để tắt reminder
      const result = await this.buyCardControllerService.setReminder(
        userId,
        0,
        30,
      );

      if (result.success) {
        await this.botCoreService.sendMessage(chatId, result.message);
      } else {
        await this.botCoreService.sendMessage(chatId, result.message);
      }
    } catch (error) {
      this.logger.error('Error in handleOffMonitorBuyCardCommand:', error);
      await this.botCoreService.sendMessage(
        chatId,
        getMessage(BotMessages.ERROR_GENERAL),
      );
    }
  }

  /**
   * Xử lý command /off_monitor_master_fund - Tắt nhắc nhở kiểm tra quỹ đối ứng quốc tế
   */
  async handleOffMonitorMasterFundCommand(
    chatId: number,
    userId: number,
  ): Promise<void> {
    try {
      const user = await this.authService.findByTelegramId(userId);
      if (!user) {
        await this.botCoreService.sendMessage(
          chatId,
          getMessage(BotMessages.ERROR_USER_NOT_FOUND),
        );
        return;
      }

      // Gọi service để tắt reminder quỹ đối ứng quốc tế
      const success =
        await this.masterFundMonitoringService.addMasterFundReminder(
          userId,
          0,
          15,
        );

      if (success) {
        await this.botCoreService.sendMessage(
          chatId,
          '✅ Đã tắt nhắc nhở theo dõi quỹ đối ứng quốc tế thành công!',
        );
      } else {
        await this.botCoreService.sendMessage(
          chatId,
          '❌ Không tìm thấy nhắc nhở quỹ đối ứng quốc tế nào để tắt!',
        );
      }
    } catch (error) {
      this.logger.error('Error in handleOffMonitorMasterFundCommand:', error);
      await this.botCoreService.sendMessage(
        chatId,
        getMessage(BotMessages.ERROR_GENERAL),
      );
    }
  }
}

