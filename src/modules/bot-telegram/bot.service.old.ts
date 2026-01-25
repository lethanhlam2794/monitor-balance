// Import các thư viện cần thiết
import { Injectable, Logger, Inject, forwardRef } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import type { Cache } from 'cache-manager';

// Import Telegram Bot API
import TelegramBot from 'node-telegram-bot-api';

// Import services và models
import { AuthService } from '../auth/auth.service';
import { UserModel, UserDocument } from '../auth/auth.model';
import { BuyCardControllerService } from '../balance-bsc/controllers/buy-card.controller';
import { PartnerControllerService } from '../balance-bsc/controllers/partner.controller';
import { AlixpayControllerService } from '../alixpay/controllers/alixpay.controller';
import { TransfiHoldstationControllerService } from '../transfi-holdstation/controllers/transfi-holdstation.controller';
import { MasterFundMonitoringService } from '../cron/services/master-fund-monitoring.service';
import { MessageBuilder, escapeMarkdownV2 } from '@shared/message_builder';
import { KeyboardBuilder, Partner } from '@shared/keyboard-builder';
import { BotCommands } from '@shared/enums/bot-commands.enum';
import {
  getMessage,
  BotMessages,
  getRegularMessageResponse,
} from '@shared/enums/bot-messages.enum';
import { ERR_CODE, TRANSFI_SENDERS_WALLET_ADDRESS } from '@shared/constants';
import { UserRole, ROLE_DESCRIPTIONS } from '../auth/enums/user-role.enum';
import { DiscordWebhookService } from '@shared/services/discord-webhook.service';

// Sử dụng type có sẵn từ node-telegram-bot-api
type TelegramMessage = TelegramBot.Message;

// Constants
const CACHE_TIMEOUT = 5 * 60 * 1000; // 5 minutes
const MAX_THRESHOLD = 1000000;

/**
 * Service xử lý Telegram Bot
 * Quản lý commands, messages và tích hợp với hệ thống auth
 */
@Injectable()
export class BotService {
  private readonly logger = new Logger(BotService.name);
  private bot: TelegramBot;

  // Retry tracking
  private retryCount = 0;
  private maxRetries = 5;
  private retryCooldown = 60000; // 1 minute cooldown after max retries
  private lastRetryTime = 0;
  private isRestarting = false;

  constructor(
    private configService: ConfigService,
    private authService: AuthService,
    private buyCardControllerService: BuyCardControllerService,
    private partnerControllerService: PartnerControllerService,
    private alixpayControllerService: AlixpayControllerService,
    private transfiHoldstationControllerService: TransfiHoldstationControllerService,
    @Inject(forwardRef(() => MasterFundMonitoringService))
    private masterFundMonitoringService: MasterFundMonitoringService,
    @InjectModel(UserModel.name) private userModel: Model<UserDocument>,
    @Inject(CACHE_MANAGER) private cacheManager: Cache,
    private discordWebhookService: DiscordWebhookService,
  ) {
    this.initializeBot();
  }

  /**
   * Khởi tạo Telegram Bot
   */
  private initializeBot(): void {
    const token = this.configService.get<string>('TELEGRAM_BOT_TOKEN');

    if (!token) {
      this.logger.error(
        'TELEGRAM_BOT_TOKEN not found in environment variables',
      );
      return;
    }

    // Thêm retry logic và timeout settings với cấu hình tốt hơn
    this.bot = new TelegramBot(token, {
      polling: {
        interval: 1000,
        autoStart: true,
        params: {
          timeout: 30, // Tăng timeout lên 30 giây để giảm lỗi timeout
        },
      },
    });
    this.setupEventHandlers();
    this.logger.log('Telegram Bot initialized successfully');
  }

  /**
   * Thiết lập các event handlers cho bot
   */
  private setupEventHandlers(): void {
    // Xử lý lỗi với retry logic
    this.bot.on('error', (error) => {
      this.logger.error('Telegram Bot Error:', error);
      // Không restart bot ngay lập tức để tránh loop
    });

    // Xử lý polling error với retry logic cải thiện
    this.bot.on('polling_error', (error) => {
      this.logger.error('Telegram Bot Polling Error:', error);

      // Chỉ restart nếu là lỗi nghiêm trọng
      const isCriticalError =
        error.message?.includes('ECONNRESET') ||
        error.message?.includes('EFATAL') ||
        error.message?.includes('ETIMEDOUT') ||
        error.message?.includes('ENOTFOUND') ||
        error.message?.includes('ECONNREFUSED');

      if (isCriticalError) {
        this.handlePollingError(error);
      } else {
        // Reset retry count cho lỗi không nghiêm trọng
        this.retryCount = 0;
      }
    });

    // Xử lý message mới
    this.bot.on('message', async (msg: TelegramMessage) => {
      await this.handleMessage(msg);
    });

    // Xử lý callback query (inline keyboard)
    this.bot.on('callback_query', async (callbackQuery) => {
      await this.handleCallbackQuery(callbackQuery);
    });
  }

  /**
   * Xử lý lỗi polling với exponential backoff và giới hạn retry
   */
  private handlePollingError(error: Error): void {
    const now = Date.now();

    // Kiểm tra cooldown period
    if (this.retryCount >= this.maxRetries) {
      const timeSinceLastRetry = now - this.lastRetryTime;
      if (timeSinceLastRetry < this.retryCooldown) {
        const remainingCooldown = Math.ceil(
          (this.retryCooldown - timeSinceLastRetry) / 1000,
        );
        this.logger.warn(
          `Bot đã retry quá ${this.maxRetries} lần. Đợi ${remainingCooldown} giây trước khi thử lại...`,
        );
        return;
      }
      // Reset retry count sau cooldown
      this.retryCount = 0;
      this.logger.log('Reset retry count sau cooldown period');
    }

    // Nếu đang restart, không restart lại
    if (this.isRestarting) {
      this.logger.warn('Bot đang restart, bỏ qua lỗi này');
      return;
    }

    this.retryCount++;
    this.lastRetryTime = now;

    // Exponential backoff: 5s, 10s, 20s, 40s, 80s
    const baseDelay = 5000;
    const backoffDelay = Math.min(
      baseDelay * Math.pow(2, this.retryCount - 1),
      80000, // Max 80 seconds
    );

    this.logger.warn(
      `Lỗi kết nối polling (lần ${this.retryCount}/${this.maxRetries}). Sẽ thử lại sau ${backoffDelay / 1000} giây...`,
    );

    // Log chi tiết lỗi
    this.logger.error(
      `Chi tiết lỗi: ${error.message || JSON.stringify(error)}`,
    );

    // Gửi thông báo đến Discord nếu retry nhiều lần
    if (this.retryCount >= 3) {
      this.discordWebhookService.auditWebhook(
        'Bot Polling Error - Multiple Retries',
        `Bot đang gặp lỗi kết nối và đã retry ${this.retryCount} lần`,
        {
          error: error.message,
          retryCount: this.retryCount,
          maxRetries: this.maxRetries,
          timestamp: new Date(),
        },
      );
    }

    // Thực hiện restart với exponential backoff
    setTimeout(() => {
      this.restartBotPolling();
    }, backoffDelay);
  }

  /**
   * Restart bot polling một cách an toàn
   */
  private async restartBotPolling(): Promise<void> {
    if (this.isRestarting) {
      return;
    }

    this.isRestarting = true;

    try {
      this.logger.log('Đang dừng bot polling...');
      await this.bot.stopPolling();

      // Đợi một chút trước khi start lại
      await new Promise((resolve) => setTimeout(resolve, 2000));

      this.logger.log('Đang khởi động lại bot polling...');
      await this.bot.startPolling();

      // Reset retry count khi restart thành công
      this.retryCount = 0;
      this.logger.log(
        `Bot polling đã được restart thành công. Retry count đã được reset.`,
      );
    } catch (restartError) {
      this.logger.error('Failed to restart bot:', restartError);
      this.logger.error(
        `Retry count: ${this.retryCount}/${this.maxRetries}. Sẽ thử lại sau...`,
      );
    } finally {
      this.isRestarting = false;
    }
  }

  private async handleMessage(msg: TelegramMessage): Promise<void> {
    try {
      // Lưu/cập nhật thông tin user vào database
      if (msg.from) {
        await this.authService.createOrUpdateUser({
          telegramId: msg.from.id,
          username: msg.from.username,
          firstName: msg.from.first_name,
          lastName: msg.from.last_name,
          languageCode: msg.from.language_code,
        });
      }

      // Xử lý commands
      if (msg.text?.startsWith('/')) {
        await this.handleCommand(msg);
      } else {
        // Xử lý message thường
        await this.handleRegularMessage(msg);
      }
    } catch (error) {
      this.logger.error('Error handling message:', error);
      await this.sendMessage(
        msg.chat.id,
        getMessage(BotMessages.ERROR_GENERAL),
      );
    }
  }

  private async handleCommand(msg: TelegramMessage): Promise<void> {
    const command = msg.text?.split(' ')[0].toLowerCase();
    const chatId = msg.chat.id;
    const userId = msg.from?.id;

    if (!userId) return;

    switch (command) {
      case BotCommands.START.toLowerCase():
        await this.handleStartCommand(chatId, userId);
        break;

      case BotCommands.HELP.toLowerCase():
      case '/help':
        await this.handleHelpCommand(chatId, userId);
        break;

      case BotCommands.PROFILE.toLowerCase():
        await this.handleProfileCommand(chatId, userId);
        break;

      case BotCommands.ADMIN.toLowerCase():
        await this.handleAdminCommand(chatId, userId);
        break;

      case BotCommands.STATS.toLowerCase():
        await this.handleStatsCommand(chatId, userId);
        break;

      case BotCommands.VIEW_BUYCARD.toLowerCase():
        await this.handleViewBuyCardCommand(chatId, userId);
        break;

      case BotCommands.MONITOR_BUY_CARD.toLowerCase():
        await this.handleMonitorBuyCardCommand(chatId, userId, msg.text);
        break;

      case BotCommands.MASTERFUND_VINACHAIN.toLowerCase():
        await this.handleAlixpayCommand(chatId, userId, msg.text);
        break;

      case BotCommands.MASTERFUND_TRANSFI.toLowerCase():
        await this.handleTransfiHoldstationCommand(chatId, userId);
        break;

      case BotCommands.MONITOR_MASTER_FUND.toLowerCase():
        await this.handleMonitorMasterFundCommand(chatId, userId, msg.text);
        break;

      case BotCommands.OFF_MONITOR_BUY_CARD.toLowerCase():
        await this.handleOffMonitorBuyCardCommand(chatId, userId);
        break;

      case BotCommands.OFF_MONITOR_MASTER_FUND.toLowerCase():
        await this.handleOffMonitorMasterFundCommand(chatId, userId);
        break;

      case BotCommands.SPAM.toLowerCase():
        await this.handleSpamCommand(chatId, userId, msg.text);
        break;

      case BotCommands.PARTNERS.toLowerCase():
        await this.handlePartnersCommand(chatId, userId);
        break;

      case BotCommands.ADD_PARTNER.toLowerCase():
        await this.handleAddPartnerCommand(chatId, userId, msg.text);
        break;

      case BotCommands.EDIT_PARTNER.toLowerCase():
        await this.handleEditPartnerCommand(chatId, userId, msg.text);
        break;

      case BotCommands.DELETE_PARTNER.toLowerCase():
        await this.handleDeletePartnerCommand(chatId, userId, msg.text);
        break;

      case BotCommands.CLEAR_CACHE.toLowerCase():
        await this.handleClearCacheCommand(chatId, userId, msg.text);
        break;

      case BotCommands.API_STATUS.toLowerCase():
        await this.handleApiStatusCommand(chatId, userId);
        break;

      case BotCommands.SET_CREDIT.toLowerCase():
        await this.handleSetCreditCommand(chatId, userId);
        break;

      case BotCommands.SET_DEBIT.toLowerCase():
        await this.handleSetDebitCommand(chatId, userId);
        break;

      case BotCommands.RESET_CREDIT_DEBIT.toLowerCase():
        await this.handleResetCreditDebitCommand(chatId, userId);
        break;

      case BotCommands.DEPOSIT.toLowerCase():
        await this.handleDepositCommand(chatId, userId);
        break;

      default:
        // Xử lý command /transficreateprefund
        if (command?.startsWith('/transficreateprefund')) {
          await this.handleTransfiCreatePrefundCommand(
            chatId,
            userId,
            msg.text,
          );
        } else {
          await this.sendMessage(
            chatId,
            getMessage(BotMessages.ERROR_UNSUPPORTED_COMMAND),
          );
        }
    }
  }

  /**
   * Xử lý command /start
   */
  private async handleStartCommand(
    chatId: number,
    userId: number,
  ): Promise<void> {
    await this.sendMessage(chatId, getMessage(BotMessages.WELCOME));
  }

  /**
   * Xử lý command /help - hiển thị help dựa trên role
   */
  private async handleHelpCommand(
    chatId: number,
    userId: number,
  ): Promise<void> {
    const user = await this.authService.findByTelegramId(userId);

    if (!user) {
      await this.sendMessage(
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

    await this.sendMessage(chatId, helpMessage);
  }

  /**
   * Xử lý command /profile
   */
  private async handleProfileCommand(
    chatId: number,
    userId: number,
  ): Promise<void> {
    const user = await this.authService.findByTelegramId(userId);

    if (!user) {
      await this.sendMessage(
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

    await this.sendMessage(chatId, profileMessage);
  }

  /**
   * Xử lý command /admin
   */
  private async handleAdminCommand(
    chatId: number,
    userId: number,
  ): Promise<void> {
    const hasPermission = await this.authService.hasPermission(
      userId,
      UserRole.ADMIN,
    );

    if (!hasPermission) {
      await this.sendMessage(
        chatId,
        getMessage(BotMessages.ERROR_NO_PERMISSION),
      );
      return;
    }

    await this.sendMessage(chatId, getMessage(BotMessages.ADMIN_PANEL));
  }

  /**
   * Xử lý command /stats
   */
  private async handleStatsCommand(
    chatId: number,
    userId: number,
  ): Promise<void> {
    const hasPermission = await this.authService.hasPermission(
      userId,
      UserRole.ADMIN,
    );

    if (!hasPermission) {
      await this.sendMessage(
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

    await this.sendMessage(chatId, statsMessage);
  }

  /**
   * Xử lý command /view_buycard
   */
  private async handleViewBuyCardCommand(
    chatId: number,
    userId: number,
  ): Promise<void> {
    try {
      await this.sendMessage(chatId, getMessage(BotMessages.BUY_CARD_LOADING));

      // Lấy thông tin user để xác định role
      const user = await this.authService.findByTelegramId(userId);
      const userRole = user?.role;

      const result =
        await this.buyCardControllerService.handleViewBuyCardCommand(userRole);

      if (result.success) {
        this.logger.log(`Keyboard: ${JSON.stringify(result.keyboard)}`);
        await this.sendMessageWithKeyboard(
          chatId,
          result.message,
          result.keyboard,
        );
      } else {
        await this.sendMessage(chatId, result.message);
      }
    } catch (error) {
      this.logger.error('Error in handleViewBuyCardCommand:', error);
      await this.sendMessage(
        chatId,
        getMessage(BotMessages.ERROR_BALANCE_CHECK_FAILED),
      );
    }
  }
  /**
   * Xử lý command /monitor_buy_card - Đặt lịch nhắc kiểm tra balance
   * Hiển thị inline keyboard để chọn ngưỡng
   */
  private async handleMonitorBuyCardCommand(
    chatId: number,
    userId: number,
    commandText?: string,
  ): Promise<void> {
    try {
      const user = await this.authService.findByTelegramId(userId);
      if (!user) {
        await this.sendMessage(
          chatId,
          getMessage(BotMessages.ERROR_USER_NOT_FOUND),
        );
        return;
      }

      const message = `🔔 *Đặt thông báo vượt ngưỡng*

Chọn partner và ngưỡng cảnh báo:

Bot sẽ gửi thông báo khi số dư của đối tác xuống dưới ngưỡng đã chọn\\.`;

      const keyboard = await this.createPartnerSelectionKeyboard();
      await this.sendMessageWithKeyboard(chatId, message, keyboard);
    } catch (error) {
      this.logger.error('Error in handleMonitorBuyCardCommand:', error);
      await this.sendMessage(chatId, getMessage(BotMessages.ERROR_GENERAL));
    }
  }

  /**
   * Xử lý command /masterfund_vinachain
   */
  private async handleAlixpayCommand(
    chatId: number,
    userId: number,
    commandText?: string,
  ): Promise<void> {
    try {
      const user = await this.authService.findByTelegramId(userId);
      if (!user) {
        await this.sendMessage(
          chatId,
          getMessage(BotMessages.ERROR_USER_NOT_FOUND),
        );
        return;
      }

      // Gửi loading message
      const loadingMsg = await this.sendMessage(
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
        await this.bot.editMessageText(result.message, {
          chat_id: chatId,
          message_id: loadingMsg.message_id,
          parse_mode: 'MarkdownV2',
          reply_markup: keyboardWithHelp,
        });
      } else {
        await this.sendMessage(chatId, result.message);
      }
    } catch (error) {
      this.logger.error('Error in handleAlixpayCommand:', error);
      await this.sendMessage(chatId, getMessage(BotMessages.ERROR_GENERAL));
    }
  }

  /**
   * Xử lý command /masterfund_transfi
   */
  private async handleTransfiHoldstationCommand(
    chatId: number,
    userId: number,
  ): Promise<void> {
    try {
      const user = await this.authService.findByTelegramId(userId);
      if (!user) {
        await this.sendMessage(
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
        await this.sendMessageWithKeyboard(
          chatId,
          result.message,
          result.keyboard,
        );
      } else {
        await this.sendMessage(chatId, result.message);
      }
    } catch (error) {
      this.logger.error('Error in handleTransfiHoldstationCommand:', error);
      await this.sendMessage(chatId, getMessage(BotMessages.ERROR_GENERAL));
    }
  }

  /**
   * Xử lý command /monitor_master_fund - Hiển thị inline keyboard để chọn ngưỡng
   */
  private async handleMonitorMasterFundCommand(
    chatId: number,
    userId: number,
    commandText?: string,
  ): Promise<void> {
    try {
      const user = await this.authService.findByTelegramId(userId);
      if (!user) {
        await this.sendMessage(
          chatId,
          getMessage(BotMessages.ERROR_USER_NOT_FOUND),
        );
        return;
      }

      const message = `🔔 *Đặt thông báo vượt ngưỡng khi*

Chọn ngưỡng cảnh báo cho quỹ đối ứng quốc tế:

Bot sẽ gửi thông báo khi số dư quỹ đối ứng quốc tế xuống dưới ngưỡng đã chọn\\.`;

      await this.sendMessageWithKeyboard(
        chatId,
        message,
        this.createMasterFundThresholdKeyboard(),
      );
    } catch (error) {
      this.logger.error('Error in handleMonitorMasterFundCommand:', error);
      await this.sendMessage(chatId, getMessage(BotMessages.ERROR_GENERAL));
    }
  }

  private getMasterFundMonitorHelpMessage(): string {
    return `**Đặt nhắc nhở kiểm tra số dư quỹ đối ứng quốc tế**

**Cú pháp:** \`/monitor_master_fund\`

Sử dụng lệnh này để chọn ngưỡng cảnh báo từ menu hoặc nhập số tùy chỉnh.

**Hoạt động:**
• Bot kiểm tra số dư theo tần suất đã chọn (10, 15, hoặc 30 phút)
• Gửi thông báo khi số dư < ngưỡng đã đặt
• Sử dụng Redis cache để tối ưu hiệu suất`;
  }

  /**
   * Xử lý command /off_monitor_buy_card - Tắt nhắc nhở kiểm tra balance
   */
  private async handleOffMonitorBuyCardCommand(
    chatId: number,
    userId: number,
  ): Promise<void> {
    try {
      const user = await this.authService.findByTelegramId(userId);
      if (!user) {
        await this.sendMessage(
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
        await this.sendMessage(chatId, result.message);
      } else {
        await this.sendMessage(chatId, result.message);
      }
    } catch (error) {
      this.logger.error('Error in handleOffMonitorBuyCardCommand:', error);
      await this.sendMessage(chatId, getMessage(BotMessages.ERROR_GENERAL));
    }
  }

  /**
   * Xử lý command /off_monitor_master_fund - Tắt nhắc nhở kiểm tra quỹ đối ứng quốc tế
   */
  private async handleOffMonitorMasterFundCommand(
    chatId: number,
    userId: number,
  ): Promise<void> {
    try {
      const user = await this.authService.findByTelegramId(userId);
      if (!user) {
        await this.sendMessage(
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
        await this.sendMessage(
          chatId,
          '✅ Đã tắt nhắc nhở theo dõi quỹ đối ứng quốc tế thành công!',
        );
      } else {
        await this.sendMessage(
          chatId,
          '❌ Không tìm thấy nhắc nhở quỹ đối ứng quốc tế nào để tắt!',
        );
      }
    } catch (error) {
      this.logger.error('Error in handleOffMonitorMasterFundCommand:', error);
      await this.sendMessage(chatId, getMessage(BotMessages.ERROR_GENERAL));
    }
  }

  private async handleThresholdSelection(
    chatId: number,
    userId: number,
    threshold: number,
  ): Promise<void> {
    try {
      const selectedPartner = await this.cacheManager.get<string>(
        `selected_partner:${userId}`,
      );
      const result = await this.buyCardControllerService.setReminder(
        userId,
        threshold,
        30,
        selectedPartner || undefined,
      );
      await this.sendMessage(chatId, result.message);
    } catch (error) {
      this.logger.error('Error in handleThresholdSelection:', error);
      await this.sendMessage(chatId, getMessage(BotMessages.ERROR_GENERAL));
    }
  }

  private async handleCustomThresholdRequest(
    chatId: number,
    userId: number,
  ): Promise<void> {
    try {
      await this.cacheManager.set(
        `waiting_threshold:${userId}`,
        true,
        CACHE_TIMEOUT,
      );
      const selectedPartner = await this.cacheManager.get<string>(
        `selected_partner:${userId}`,
      );
      let partnerLabel = 'Buy Card Fund';
      if (selectedPartner) {
        try {
          const partner =
            await this.partnerControllerService.getPartnerByName(
              selectedPartner,
            );
          if (partner?.displayName) {
            partnerLabel = partner.displayName.replace(
              /[_*\[\]()~`>#+=|{}.!-]/g,
              '\\$&',
            );
          } else {
            partnerLabel = selectedPartner;
          }
        } catch {}
      }
      await this.sendMessage(
        chatId,
        `*Nhập ngưỡng tùy chỉnh*\n\nVui lòng nhập số USDT cho ngưỡng cảnh báo \\ (ví dụ: 1500\\ )\n\nBot sẽ gửi thông báo khi số dư ${partnerLabel} xuống dưới ngưỡng này\\.`,
      );
    } catch (error) {
      this.logger.error('Error in handleCustomThresholdRequest:', error);
      await this.sendMessage(chatId, getMessage(BotMessages.ERROR_GENERAL));
    }
  }

  /**
   * Xử lý message thường (không phải command)
   */
  private async handleRegularMessage(msg: TelegramMessage): Promise<void> {
    const userId = msg.from?.id;
    const text = msg.text || '';

    if (!userId) return;

    // Kiểm tra xem user có đang chờ nhập threshold tùy chỉnh không
    const isWaitingThreshold = await this.cacheManager.get<boolean>(
      `waiting_threshold:${userId}`,
    );
    const isWaitingMasterThreshold = await this.cacheManager.get<boolean>(
      `waiting_master_threshold:${userId}`,
    );
    const isWaitingCredit = await this.cacheManager.get<boolean>(
      `waiting_credit:${userId}`,
    );
    const isWaitingDebit = await this.cacheManager.get<boolean>(
      `waiting_debit:${userId}`,
    );
    const isWaitingDepositUsername = await this.cacheManager.get<boolean>(
      `waiting_deposit_username:${userId}`,
    );
    const isAddingPartner = await this.cacheManager.get<any>(
      `adding_partner:${userId}`,
    );

    if (isWaitingThreshold) {
      await this.handleCustomThresholdInput(msg.chat.id, userId, text);
      return;
    }

    if (isWaitingMasterThreshold) {
      await this.handleMasterCustomThresholdInput(msg.chat.id, userId, text);
      return;
    }

    if (isWaitingCredit) {
      await this.handleCreditInput(msg.chat.id, userId, text);
      return;
    }

    if (isWaitingDebit) {
      await this.handleDebitInput(msg.chat.id, userId, text);
      return;
    }

    if (isWaitingDepositUsername) {
      await this.handleDepositUsernameInput(msg.chat.id, userId, text);
      return;
    }

    if (isAddingPartner) {
      await this.handlePartnerCreationStep(
        msg.chat.id,
        userId,
        text,
        isAddingPartner,
      );
      return;
    }

    // Kiểm tra nếu đang chờ nhập số tiền custom cho transfi
    const isWaitingTransfiCustomAmount = await this.cacheManager.get<{
      cryptoTicker: string;
    }>(`transfi_custom_amount:${userId}`);

    if (isWaitingTransfiCustomAmount) {
      await this.handleTransfiCustomAmountInput(
        msg.chat.id,
        userId,
        text,
        isWaitingTransfiCustomAmount.cryptoTicker,
      );
      return;
    }

    // Kiểm tra nếu đang chờ nhập sendersWalletAddress cho transfi
    const isWaitingTransfiWallet = await this.cacheManager.get<{
      cryptoTicker: string;
      amount: number;
    }>(`transfi_wallet:${userId}`);

    if (isWaitingTransfiWallet) {
      await this.handleTransfiWalletInput(
        msg.chat.id,
        userId,
        text,
        isWaitingTransfiWallet.cryptoTicker,
        isWaitingTransfiWallet.amount,
      );
      return;
    }

    // Xử lý message thường
    const response = getRegularMessageResponse(text);
    await this.sendMessage(msg.chat.id, response);
  }

  private async handleCustomThresholdInput(
    chatId: number,
    userId: number,
    input: string,
  ): Promise<void> {
    try {
      await this.cacheManager.del(`waiting_threshold:${userId}`);
      const threshold = this.parseThresholdInput(input);

      const validationError = this.validateThreshold(threshold);
      if (validationError) {
        await this.sendMessage(chatId, validationError);
        return;
      }

      const selectedPartner = await this.cacheManager.get<string>(
        `selected_partner:${userId}`,
      );

      const result = await this.buyCardControllerService.setReminder(
        userId,
        threshold,
        30,
        selectedPartner || undefined,
      );
      await this.sendMessage(chatId, result.message);
    } catch (error) {
      this.logger.error('Error in handleCustomThresholdInput:', error);
      await this.sendMessage(chatId, getMessage(BotMessages.ERROR_GENERAL));
    }
  }

  private async handleMasterThresholdSelection(
    chatId: number,
    userId: number,
    threshold: number,
  ): Promise<void> {
    try {
      await this.cacheManager.set(
        `master_threshold:${userId}`,
        threshold,
        CACHE_TIMEOUT,
      );
      const message = `*Chọn khoảng thời gian kiểm tra*

Ngưỡng: ${threshold} USDT

Chọn tần suất kiểm tra:`;

      await this.sendMessageWithKeyboard(
        chatId,
        message,
        this.createIntervalKeyboard(),
      );
    } catch (error) {
      this.logger.error('Error in handleMasterThresholdSelection:', error);
      await this.sendMessage(chatId, getMessage(BotMessages.ERROR_GENERAL));
    }
  }

  private async handleMasterCustomThresholdRequest(
    chatId: number,
    userId: number,
  ): Promise<void> {
    try {
      await this.cacheManager.set(
        `waiting_master_threshold:${userId}`,
        true,
        CACHE_TIMEOUT,
      );
      await this.sendMessage(
        chatId,
        `*Nhập ngưỡng tùy chỉnh cho quỹ đối ứng quốc tế*

Vui lòng nhập số USDT cho ngưỡng cảnh báo \\(ví dụ: 2000\\)

Bot sẽ gửi thông báo khi số dư quỹ đối ứng quốc tế xuống dưới ngưỡng này\\.`,
      );
    } catch (error) {
      this.logger.error('Error in handleMasterCustomThresholdRequest:', error);
      await this.sendMessage(chatId, getMessage(BotMessages.ERROR_GENERAL));
    }
  }

  private async handleMasterIntervalSelection(
    chatId: number,
    userId: number,
    intervalMinutes: number,
  ): Promise<void> {
    try {
      const threshold = await this.cacheManager.get<number>(
        `master_threshold:${userId}`,
      );

      if (!threshold) {
        await this.sendMessage(
          chatId,
          '❌ Đã hết thời gian chờ. Vui lòng bắt đầu lại.',
        );
        return;
      }

      await this.cacheManager.del(`master_threshold:${userId}`);
      const success =
        await this.masterFundMonitoringService.addMasterFundReminder(
          userId,
          threshold,
          intervalMinutes,
        );

      const message = success
        ? `**✅ Đã đặt nhắc nhở quỹ đối ứng quốc tế thành công!**

**Ngưỡng cảnh báo:** ${threshold} USDT
**Khoảng cách kiểm tra:** ${intervalMinutes} phút
**Trạng thái:** Hoạt động

Bot sẽ tự động kiểm tra số dư quỹ đối ứng quốc tế và gửi cảnh báo khi số dư < ${threshold} USDT\\.`
        : '❌ Có lỗi xảy ra khi đặt nhắc nhở quỹ đối ứng quốc tế!';

      await this.sendMessage(chatId, message);
    } catch (error) {
      this.logger.error('Error in handleMasterIntervalSelection:', error);
      await this.sendMessage(chatId, getMessage(BotMessages.ERROR_GENERAL));
    }
  }

  private async handleMasterCustomThresholdInput(
    chatId: number,
    userId: number,
    input: string,
  ): Promise<void> {
    try {
      await this.cacheManager.del(`waiting_master_threshold:${userId}`);
      const threshold = this.parseThresholdInput(input);

      const validationError = this.validateThreshold(threshold);
      if (validationError) {
        await this.sendMessage(chatId, validationError.replace('1500', '2000'));
        return;
      }

      await this.cacheManager.set(
        `master_threshold:${userId}`,
        threshold,
        CACHE_TIMEOUT,
      );
      const message = `*Chọn khoảng thời gian kiểm tra*

Ngưỡng: ${threshold} USDT

Chọn tần suất kiểm tra:`;

      await this.sendMessageWithKeyboard(
        chatId,
        message,
        this.createIntervalKeyboard(),
      );
    } catch (error) {
      this.logger.error('Error in handleMasterCustomThresholdInput:', error);
      await this.sendMessage(chatId, getMessage(BotMessages.ERROR_GENERAL));
    }
  }

  /**
   * Xử lý callback query từ inline keyboard
   */
  private async handleCallbackQuery(
    callbackQuery: TelegramBot.CallbackQuery,
  ): Promise<void> {
    try {
      const chatId = callbackQuery.message?.chat.id;
      const data = callbackQuery.data;
      const userId = callbackQuery.from.id;

      if (!chatId) return;

      // Xử lý các callback data khác nhau
      switch (data) {
        case 'help':
          await this.handleHelpCommand(chatId, userId);
          break;
        case 'profile':
          await this.handleProfileCommand(chatId, userId);
          break;
        case 'threshold_200':
          await this.handleThresholdSelection(chatId, userId, 200);
          break;
        case 'threshold_500':
          await this.handleThresholdSelection(chatId, userId, 500);
          break;
        case 'threshold_1000':
          await this.handleThresholdSelection(chatId, userId, 1000);
          break;
        case 'threshold_custom':
          await this.handleCustomThresholdRequest(chatId, userId);
          break;
        case 'threshold_cancel':
          await this.bot.answerCallbackQuery(callbackQuery.id, {
            text: 'Đã ngưng cài đặt thông báo',
            show_alert: false,
          });
          // Gửi lại lệnh help
          await this.handleHelpCommand(chatId, userId);
          break;
        case 'master_threshold_500':
          await this.handleMasterThresholdSelection(chatId, userId, 500);
          break;
        case 'master_threshold_1000':
          await this.handleMasterThresholdSelection(chatId, userId, 1000);
          break;
        case 'master_threshold_1500':
          await this.handleMasterThresholdSelection(chatId, userId, 1500);
          break;
        case 'master_threshold_custom':
          await this.handleMasterCustomThresholdRequest(chatId, userId);
          break;
        case 'master_threshold_cancel':
          await this.bot.answerCallbackQuery(callbackQuery.id, {
            text: 'Đã ngưng cài đặt thông báo',
            show_alert: false,
          });
          // Gửi lại lệnh help
          await this.handleHelpCommand(chatId, userId);
          break;
        case 'monitor_partner_buycard':
          await this.handlePartnerSelection(chatId, userId, 'buycard');
          break;
        case 'monitor_partner_vinachain':
          await this.handlePartnerSelection(chatId, userId, 'vinachain');
          break;
        case 'monitor_partner_list':
          await this.handlePartnerListSelection(chatId, userId);
          break;
        case 'monitor_cancel':
          await this.bot.answerCallbackQuery(callbackQuery.id, {
            text: 'Đã hủy cài đặt thông báo',
            show_alert: false,
          });
          await this.handleHelpCommand(chatId, userId);
          break;
        case 'transfi_view_balance':
          // Answer callback ngay để tránh timeout
          await this.bot.answerCallbackQuery(callbackQuery.id, {
            text: 'Bạn bình tĩnh. Tôi sẽ quay lại ngay...',
            show_alert: false,
          });
          await this.handleTransfiViewBalance(chatId, userId);
          break;
        case 'transfi_back_to_menu':
          // Answer callback ngay
          await this.bot.answerCallbackQuery(callbackQuery.id);
          this.logger.warn(
            `User ${userId} (${chatId}) clicked "Quay lại" button in Transfi menu`,
          );
          await this.handleTransfiHoldstationCommand(chatId, userId);
          break;
        case 'transfi_topup':
          // Answer callback ngay
          await this.bot.answerCallbackQuery(callbackQuery.id, {
            text: 'Bạn bình tĩnh. Tôi sẽ quay lại ngay...',
            show_alert: false,
          });
          await this.handleTransfiTopup(chatId, userId);
          break;
        case 'master_interval_10':
          await this.handleMasterIntervalSelection(chatId, userId, 10);
          break;
        case 'master_interval_15':
          await this.handleMasterIntervalSelection(chatId, userId, 15);
          break;
        case 'master_interval_30':
          await this.handleMasterIntervalSelection(chatId, userId, 30);
          break;
        default:
          // Xử lý callback cho quỹ đối ứng quốc tế wallet selection
          if (data?.startsWith('master_wallet_')) {
            await this.handleMasterFundWalletCallback(
              chatId,
              userId,
              data,
              callbackQuery.id,
            );
          }
          // Xử lý callback cho partner selection
          else if (data?.startsWith('view_partner_')) {
            const partnerName = data.replace('view_partner_', '');
            await this.handleViewPartnerCallback(
              chatId,
              userId,
              partnerName,
              callbackQuery.id,
            );
          } else if (data?.startsWith('monitor_partner_')) {
            const partnerName = data.replace('monitor_partner_', '');
            await this.handlePartnerSelection(chatId, userId, partnerName);
          } else if (data?.startsWith('transfi_symbol_')) {
            const symbol = data.replace('transfi_symbol_', '');
            await this.handleTransfiSymbolSelection(chatId, userId, symbol);
          } else if (data?.startsWith('transfi_network_')) {
            // Format: transfi_network_<symbol>_<network>
            const parts = data.replace('transfi_network_', '').split('_');
            const symbol = parts[0];
            const network = parts.slice(1).join('_'); // Trường hợp network có dấu gạch dưới
            await this.handleTransfiNetworkSelection(
              chatId,
              userId,
              symbol,
              network,
            );
          } else if (data?.startsWith('transfi_amount_')) {
            await this.bot.answerCallbackQuery(callbackQuery.id);
            if (data.startsWith('transfi_amount_custom_')) {
              // Format: transfi_amount_custom_<cryptoTicker>
              const cryptoTicker = data.replace('transfi_amount_custom_', '');
              await this.handleTransfiCustomAmount(
                chatId,
                userId,
                cryptoTicker,
              );
            } else {
              // Format: transfi_amount_<cryptoTicker>_<amount>
              // Tách từ cuối lên: amount là số cuối cùng, phần còn lại là cryptoTicker
              const withoutPrefix = data.replace('transfi_amount_', '');
              const lastUnderscoreIndex = withoutPrefix.lastIndexOf('_');

              if (lastUnderscoreIndex === -1) {
                this.logger.error(`Invalid transfi_amount callback: ${data}`);
                return;
              }

              const cryptoTicker = withoutPrefix.substring(
                0,
                lastUnderscoreIndex,
              );
              const amountStr = withoutPrefix.substring(
                lastUnderscoreIndex + 1,
              );
              const amount = parseFloat(amountStr);

              if (isNaN(amount) || amount <= 0) {
                this.logger.error(`Invalid amount in callback: ${amountStr}`);
                return;
              }

              await this.handleTransfiAmountSelection(
                chatId,
                userId,
                cryptoTicker,
                amount,
              );
            }
          } else {
            await this.bot.answerCallbackQuery(callbackQuery.id, {
              text: getMessage(BotMessages.CALLBACK_FEATURE_DEVELOPING),
              show_alert: true,
            });
          }
      }

      // Xác nhận đã xử lý callback
      await this.bot.answerCallbackQuery(callbackQuery.id);
    } catch (error) {
      this.logger.error('Error handling callback query:', error);
    }
  }

  /**
   * Xử lý callback khi bấm vào các nút network trong quỹ đối ứng quốc tế
   */
  private async handleMasterFundWalletCallback(
    chatId: number,
    userId: number,
    callbackData: string,
    callbackQueryId: string,
  ): Promise<void> {
    try {
      // Parse callback_data: master_wallet_NETWORK
      const network = callbackData.replace('master_wallet_', ''); // BEP20, ERC20, SOL, TON, TRC20, hoặc PARTNER

      if (!network) {
        await this.bot.answerCallbackQuery(callbackQueryId, {
          text: 'Lỗi: Không thể lấy thông tin network',
          show_alert: false,
        });
        return;
      }

      let address: string | null = null;
      let displayName: string;

      // Nếu là Partner Deposit Wallet, lấy từ config
      if (network === 'PARTNER') {
        address = this.alixpayControllerService.getPartnerWalletAddress();
        displayName = 'Partner Deposit Wallet';
      } else {
        // Lấy địa chỉ từ API/service
        const result =
          await this.alixpayControllerService.getWalletAddressByNetwork(
            network,
          );

        if (!result.success || !result.address) {
          await this.bot.answerCallbackQuery(callbackQueryId, {
            text: `Không tìm thấy địa chỉ ví cho ${network}`,
            show_alert: false,
          });
          return;
        }

        address = result.address;
        displayName = network;
      }

      if (!address) {
        await this.bot.answerCallbackQuery(callbackQueryId, {
          text: 'Lỗi: Không tìm thấy địa chỉ ví',
          show_alert: false,
        });
        return;
      }

      // Tạo message hiển thị địa chỉ
      const message = MessageBuilder.buildMasterFundWalletMessage(
        displayName,
        address,
      );

      // Tạo keyboard với nút copy
      const keyboard =
        KeyboardBuilder.buildCopyMultipleWalletsKeyboard(address);

      // Gửi message với keyboard
      await this.sendMessageWithKeyboard(chatId, message, keyboard);
    } catch (error) {
      this.logger.error('Error in handleMasterFundWalletCallback:', error);
      await this.bot.answerCallbackQuery(callbackQueryId, {
        text: 'Lỗi khi xử lý yêu cầu',
        show_alert: false,
      });
    }
  }

  async sendMessage(
    chatId: number,
    text: string,
    options?: TelegramBot.SendMessageOptions,
  ): Promise<TelegramBot.Message> {
    try {
      // Tự động thêm nút /help vào keyboard
      let keyboardWithHelp: TelegramBot.InlineKeyboardMarkup | undefined;

      if (options?.reply_markup) {
        // Chỉ merge với InlineKeyboardMarkup
        if ('inline_keyboard' in options.reply_markup) {
          keyboardWithHelp = KeyboardBuilder.mergeKeyboardWithHelp(
            options.reply_markup as TelegramBot.InlineKeyboardMarkup,
          );
        } else {
          // Nếu là ReplyKeyboardMarkup hoặc ReplyKeyboardRemove, giữ nguyên và thêm InlineKeyboardMarkup
          keyboardWithHelp = KeyboardBuilder.buildHelpKeyboard();
        }
      } else {
        // Không có keyboard, thêm keyboard với nút /help
        keyboardWithHelp = KeyboardBuilder.buildHelpKeyboard();
      }

      // Mặc định không dùng Markdown để tránh lỗi parse
      return await this.bot.sendMessage(chatId, text, {
        parse_mode: undefined,
        ...options,
        reply_markup: keyboardWithHelp,
      });
    } catch (error) {
      this.logger.error(`Error sending message to ${chatId}:`, error);
      throw error;
    }
  }

  async sendMessageWithKeyboard(
    chatId: number,
    text: string,
    keyboard?: TelegramBot.InlineKeyboardMarkup,
  ): Promise<void> {
    try {
      // Tự động thêm nút /help vào keyboard
      const keyboardWithHelp = KeyboardBuilder.mergeKeyboardWithHelp(keyboard);

      await this.bot.sendMessage(chatId, text, {
        parse_mode: 'MarkdownV2',
        reply_markup: keyboardWithHelp,
      });
    } catch (error) {
      this.logger.error(
        `Error sending message with keyboard to ${chatId}:`,
        error,
      );

      // Try sending without Markdown if MarkdownV2 fails
      try {
        // Tự động thêm nút /help vào keyboard
        const keyboardWithHelp =
          KeyboardBuilder.mergeKeyboardWithHelp(keyboard);

        await this.bot.sendMessage(
          chatId,
          text.replace(/[*_`[\]()~>#+=|{}.!-]/g, ''),
          {
            reply_markup: keyboardWithHelp,
          },
        );
      } catch (fallbackError) {
        this.logger.error(`Fallback send also failed:`, fallbackError);

        // Log audit cho lỗi gửi message
        await this.discordWebhookService.auditWebhook(
          'Bot Error: Send Message with Keyboard',
          `Failed to send message with keyboard to user ${chatId}`,
          {
            chatId,
            error: (error as any)?.message || String(error),
            timestamp: new Date(),
          },
        );
      }
    }
  }

  /**
   * Lấy thông tin bot
   */
  async getBotInfo(): Promise<TelegramBot.User> {
    try {
      return await this.bot.getMe();
    } catch (error) {
      this.logger.error('Error getting bot info:', error);
      throw error;
    }
  }

  // Helper methods for keyboards
  private async createPartnerSelectionKeyboard() {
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

  private createBuyCardThresholdKeyboard() {
    return KeyboardBuilder.buildBuyCardThresholdKeyboard();
  }

  private createMasterFundThresholdKeyboard() {
    return KeyboardBuilder.buildMasterFundThresholdKeyboard();
  }

  /**
   * Handle partner selection for monitoring
   */
  private async handlePartnerSelection(
    chatId: number,
    userId: number,
    partnerName: string,
  ): Promise<void> {
    try {
      // Get partner info to get displayName
      const partner =
        await this.partnerControllerService.getPartnerByName(partnerName);

      if (!partner) {
        await this.sendMessage(
          chatId,
          '❌ Không tìm thấy partner. Vui lòng thử lại.',
        );
        return;
      }

      // Use displayName instead of name
      const displayName = partner.displayName;
      const escapedDisplayName = displayName.replace(
        /[_*[\]()~`>#+=|{}.!-]/g,
        '\\$&',
      );

      const message = `🔔 *Đặt thông báo cho ${escapedDisplayName}*

Chọn ngưỡng cảnh báo:

Bot sẽ gửi thông báo khi số dư ${escapedDisplayName} xuống dưới ngưỡng đã chọn\\.`;

      await this.sendMessageWithKeyboard(
        chatId,
        message,
        this.createBuyCardThresholdKeyboard(),
      );
      await this.cacheManager.set(
        `selected_partner:${userId}`,
        partner.name,
        CACHE_TIMEOUT,
      );
    } catch (error) {
      this.logger.error('Error in handlePartnerSelection:', error);
      await this.sendMessage(chatId, getMessage(BotMessages.ERROR_GENERAL));
    }
  }

  /**
   * Handle partner list selection
   */
  private async handlePartnerListSelection(
    chatId: number,
    userId: number,
  ): Promise<void> {
    try {
      // Get partners from controller
      const partners = await this.partnerControllerService.getAllPartners();

      if (!partners || partners.length === 0) {
        await this.sendMessage(
          chatId,
          '❌ Không tìm thấy partner nào. Vui lòng thử lại sau.',
        );
        return;
      }

      const message = `📋 *Chọn Partner để Monitor*

Chọn partner từ danh sách bên dưới:`;

      const keyboard = this.createPartnerListKeyboard(partners);
      await this.sendMessageWithKeyboard(chatId, message, keyboard);
    } catch (error) {
      this.logger.error('Error in handlePartnerListSelection:', error);
      await this.sendMessage(chatId, getMessage(BotMessages.ERROR_GENERAL));
    }
  }

  /**
   * Create keyboard for partner list
   */
  private createPartnerListKeyboard(partners: any[]) {
    const partnerList: Partner[] = partners.map((p) => ({
      name: p.name,
      displayName: p.displayName,
      walletAddress: p.walletAddress,
    }));

    return KeyboardBuilder.buildPartnerSelectionKeyboard(partnerList);
  }

  private createIntervalKeyboard() {
    return KeyboardBuilder.buildMasterFundIntervalKeyboard();
  }

  // Helper methods for validation
  private validateThreshold(threshold: number): string | null {
    if (isNaN(threshold) || threshold <= 0) {
      return '❌ Số không hợp lệ! Vui lòng nhập một số dương \\(ví dụ: 1500\\)';
    }
    if (threshold > MAX_THRESHOLD) {
      return '❌ Ngưỡng quá lớn! Vui lòng nhập số nhỏ hơn 1,000,000 USDT';
    }
    return null;
  }

  private parseThresholdInput(input: string): number {
    return parseFloat(input.replace(/[^\d.]/g, ''));
  }

  /**
   * Handle /spam command - Spam call API Buy Card (Dev only)
   */
  private async handleSpamCommand(
    chatId: number,
    userId: number,
    messageText?: string,
  ): Promise<void> {
    try {
      // Check if user is DEV
      const user = await this.authService.findByTelegramId(userId);
      if (!user || user.role !== UserRole.DEV) {
        await this.sendMessage(
          chatId,
          '❌ Chỉ có Developer mới được sử dụng lệnh này!',
        );
        return;
      }

      // Parse spam parameters
      const args = messageText?.split(' ').slice(1) || [];
      const count = parseInt(args[0]) || 10; // Default 10 calls
      const delay = parseInt(args[1]) || 1000; // Default 1 second delay

      if (count > 100) {
        await this.sendMessage(
          chatId,
          '❌ Số lần spam không được vượt quá 100!',
        );
        return;
      }

      if (delay < 100) {
        await this.sendMessage(chatId, '❌ Delay không được nhỏ hơn 100ms!');
        return;
      }

      await this.sendMessage(
        chatId,
        `🚀 Bắt đầu spam API Buy Card...\n` +
          `📊 Số lần: ${count}\n` +
          `⏱️ Delay: ${delay}ms\n` +
          `⏰ Bắt đầu lúc: ${new Date().toLocaleString('vi-VN')}`,
      );

      let successCount = 0;
      let errorCount = 0;
      const startTime = Date.now();

      // Spam API calls
      for (let i = 1; i <= count; i++) {
        try {
          const result =
            await this.buyCardControllerService.handleViewBuyCardCommand();

          if (result.success) {
            successCount++;
            this.logger.log(`Spam call ${i}/${count}: Success`);
          } else {
            errorCount++;
            this.logger.warn(
              `Spam call ${i}/${count}: Failed - ${result.message}`,
            );
          }
        } catch (error) {
          errorCount++;
          this.logger.error(
            `Spam call ${i}/${count}: Error - ${error.message}`,
          );
        }

        // Delay between calls
        if (i < count) {
          await new Promise((resolve) => setTimeout(resolve, delay));
        }
      }

      const endTime = Date.now();
      const totalTime = endTime - startTime;

      // Send results
      const resultMessage =
        `✅ Spam hoàn thành!\n\n` +
        `📊 Kết quả:\n` +
        `   • Thành công: ${successCount}/${count}\n` +
        `   • Lỗi: ${errorCount}/${count}\n` +
        `   • Tỷ lệ thành công: ${((successCount / count) * 100).toFixed(1)}%\n\n` +
        `⏱️ Thời gian:\n` +
        `   • Tổng thời gian: ${(totalTime / 1000).toFixed(2)}s\n` +
        `   • Thời gian trung bình/call: ${(totalTime / count).toFixed(0)}ms\n` +
        `   • Delay giữa các call: ${delay}ms\n\n` +
        `⏰ Kết thúc lúc: ${new Date().toLocaleString('vi-VN')}`;

      await this.sendMessage(chatId, resultMessage);
    } catch (error) {
      this.logger.error('Error in handleSpamCommand:', error);
      await this.sendMessage(
        chatId,
        '❌ Có lỗi xảy ra khi thực hiện spam command!',
      );
    }
  }

  /**
   * Xử lý lệnh /partners
   */
  private async handlePartnersCommand(
    chatId: number,
    userId: number,
  ): Promise<void> {
    try {
      // Check admin permission
      const hasAdmin = await this.authService.hasPermission(
        userId,
        UserRole.ADMIN,
      );
      if (!hasAdmin) {
        await this.sendMessage(
          chatId,
          getMessage(BotMessages.ERROR_NO_PERMISSION),
        );
        return;
      }

      const result =
        await this.partnerControllerService.handlePartnersCommand();

      if (result.success) {
        await this.sendMessageWithKeyboard(
          chatId,
          result.message,
          result.keyboard,
        );
      } else {
        await this.sendMessage(chatId, result.message);
      }
    } catch (error) {
      this.logger.error('Error in handlePartnersCommand:', error);
      await this.sendMessage(
        chatId,
        '❌ Có lỗi xảy ra khi xử lý lệnh partners!',
      );
    }
  }

  /**
   * Xử lý lệnh /add_partner - Bắt đầu flow tạo partner từng bước
   */
  private async handleAddPartnerCommand(
    chatId: number,
    userId: number,
    messageText?: string,
  ): Promise<void> {
    try {
      // Check admin permission
      const hasAdmin = await this.authService.hasPermission(
        userId,
        UserRole.ADMIN,
      );
      if (!hasAdmin) {
        await this.sendMessage(
          chatId,
          getMessage(BotMessages.ERROR_NO_PERMISSION),
        );
        return;
      }

      // Bắt đầu flow tạo partner từng bước
      await this.cacheManager.set(
        `adding_partner:${userId}`,
        { step: 'name' },
        CACHE_TIMEOUT,
      );

      await this.sendMessage(
        chatId,
        '🆕 **Thêm Partner Mới**\n\n' +
          '**Bước 1/3: Nhập tên ID của partner**\n\n' +
          'Vui lòng nhập tên ID cho partner \\(không có khoảng trắng, chỉ chữ cái, số và dấu gạch dưới\\)\n\n' +
          '**Ví dụ:** `partner_a`, `vinachain_v2`, `new_partner`\n\n' +
          '💡 Tên này sẽ được dùng làm ID duy nhất cho partner\\.',
      );
    } catch (error) {
      this.logger.error('Error in handleAddPartnerCommand:', error);
      await this.sendMessage(
        chatId,
        '❌ Có lỗi xảy ra khi bắt đầu tạo partner!',
      );
    }
  }

  /**
   * Xử lý lệnh /edit_partner
   */
  private async handleEditPartnerCommand(
    chatId: number,
    userId: number,
    messageText?: string,
  ): Promise<void> {
    try {
      // Check admin permission
      const hasAdmin = await this.authService.hasPermission(
        userId,
        UserRole.ADMIN,
      );
      if (!hasAdmin) {
        await this.sendMessage(
          chatId,
          getMessage(BotMessages.ERROR_NO_PERMISSION),
        );
        return;
      }

      const result =
        await this.partnerControllerService.handleEditPartnerCommand(
          messageText,
        );
      await this.sendMessage(chatId, result.message);
    } catch (error) {
      this.logger.error('Error in handleEditPartnerCommand:', error);
      await this.sendMessage(chatId, '❌ Có lỗi xảy ra khi chỉnh sửa partner!');
    }
  }

  /**
   * Xử lý lệnh /delete_partner
   */
  private async handleDeletePartnerCommand(
    chatId: number,
    userId: number,
    messageText?: string,
  ): Promise<void> {
    try {
      // Check admin permission
      const hasAdmin = await this.authService.hasPermission(
        userId,
        UserRole.ADMIN,
      );
      if (!hasAdmin) {
        await this.sendMessage(
          chatId,
          getMessage(BotMessages.ERROR_NO_PERMISSION),
        );
        return;
      }

      const result =
        await this.partnerControllerService.handleDeletePartnerCommand(
          messageText,
        );
      await this.sendMessage(chatId, result.message);
    } catch (error) {
      this.logger.error('Error in handleDeletePartnerCommand:', error);
      await this.sendMessage(chatId, '❌ Có lỗi xảy ra khi xóa partner!');
    }
  }

  /**
   * Xử lý lệnh /clear_cache
   */
  private async handleClearCacheCommand(
    chatId: number,
    userId: number,
    messageText?: string,
  ): Promise<void> {
    try {
      // Check admin permission
      const hasAdmin = await this.authService.hasPermission(
        userId,
        UserRole.ADMIN,
      );
      if (!hasAdmin) {
        await this.sendMessage(
          chatId,
          getMessage(BotMessages.ERROR_NO_PERMISSION),
        );
        return;
      }

      const args = messageText?.split(' ').slice(1) || [];

      // Không còn cache nữa vì sử dụng ethers.js trực tiếp từ blockchain
      await this.sendMessage(
        chatId,
        'ℹ️ **Thông tin:**\n\n' +
          'Hệ thống hiện sử dụng ethers.js để lấy balance trực tiếp từ blockchain.\n' +
          'Không còn sử dụng cache nữa, mỗi request sẽ lấy dữ liệu mới nhất từ blockchain.',
      );
    } catch (error) {
      this.logger.error('Error in handleClearCacheCommand:', error);
      await this.sendMessage(chatId, '❌ Có lỗi xảy ra khi xóa cache!');
    }
  }

  /**
   * Xử lý lệnh /api_status
   */
  private async handleApiStatusCommand(
    chatId: number,
    userId: number,
  ): Promise<void> {
    try {
      // Check admin permission
      const hasAdmin = await this.authService.hasPermission(
        userId,
        UserRole.ADMIN,
      );
      if (!hasAdmin) {
        await this.sendMessage(
          chatId,
          getMessage(BotMessages.ERROR_NO_PERMISSION),
        );
        return;
      }

      // Không còn API key nữa vì sử dụng ethers.js trực tiếp
      await this.sendMessage(
        chatId,
        'ℹ️ **Thông tin:**\n\n' +
          'Hệ thống hiện sử dụng ethers.js để lấy balance trực tiếp từ blockchain qua RPC công khai.\n' +
          'Không còn sử dụng Etherscan API key nữa.',
      );
    } catch (error) {
      this.logger.error('Error in handleApiStatusCommand:', error);
      await this.sendMessage(
        chatId,
        '❌ Có lỗi xảy ra khi lấy trạng thái API!',
      );
    }
  }

  /**
   * Xử lý lệnh /set_credit - Yêu cầu nhập số credit
   */
  private async handleSetCreditCommand(
    chatId: number,
    userId: number,
  ): Promise<void> {
    try {
      // Check admin permission
      const hasAdmin = await this.authService.hasPermission(
        userId,
        UserRole.ADMIN,
      );
      if (!hasAdmin) {
        await this.sendMessage(
          chatId,
          getMessage(BotMessages.ERROR_NO_PERMISSION),
        );
        return;
      }

      await this.cacheManager.set(
        `waiting_credit:${userId}`,
        true,
        CACHE_TIMEOUT,
      );
      await this.sendMessage(
        chatId,
        '📝 *Cập nhật Credit*\n\nVui lòng nhập số USDT cho credit \\(ví dụ: 100\\)\n\nCredit sẽ được cộng vào available\\.',
      );
    } catch (error) {
      this.logger.error('Error in handleSetCreditCommand:', error);
      await this.sendMessage(chatId, '❌ Có lỗi xảy ra khi cập nhật credit!');
    }
  }

  /**
   * Xử lý lệnh /set_debit - Yêu cầu nhập số debit
   */
  private async handleSetDebitCommand(
    chatId: number,
    userId: number,
  ): Promise<void> {
    try {
      // Check admin permission
      const hasAdmin = await this.authService.hasPermission(
        userId,
        UserRole.ADMIN,
      );
      if (!hasAdmin) {
        await this.sendMessage(
          chatId,
          getMessage(BotMessages.ERROR_NO_PERMISSION),
        );
        return;
      }

      await this.cacheManager.set(
        `waiting_debit:${userId}`,
        true,
        CACHE_TIMEOUT,
      );
      await this.sendMessage(
        chatId,
        '📝 *Cập nhật Debit*\n\nVui lòng nhập số USDT cho debit \\(ví dụ: 50\\)\n\nDebit sẽ được trừ từ available\\.',
      );
    } catch (error) {
      this.logger.error('Error in handleSetDebitCommand:', error);
      await this.sendMessage(chatId, '❌ Có lỗi xảy ra khi cập nhật debit!');
    }
  }

  /**
   * Xử lý lệnh /reset_credit_debit - Reset credit và debit về 0
   */
  private async handleResetCreditDebitCommand(
    chatId: number,
    userId: number,
  ): Promise<void> {
    try {
      // Check admin permission
      const hasAdmin = await this.authService.hasPermission(
        userId,
        UserRole.ADMIN,
      );
      if (!hasAdmin) {
        await this.sendMessage(
          chatId,
          getMessage(BotMessages.ERROR_NO_PERMISSION),
        );
        return;
      }

      const result =
        await this.alixpayControllerService.resetCreditDebit(userId);

      if (result.success) {
        await this.sendMessage(chatId, `✅ ${result.message}`);
      } else {
        await this.sendMessage(chatId, `❌ ${result.message}`);
      }
    } catch (error) {
      this.logger.error('Error in handleResetCreditDebitCommand:', error);
      await this.sendMessage(
        chatId,
        '❌ Có lỗi xảy ra khi reset credit/debit!',
      );
    }
  }

  /**
   * Xử lý input credit từ user
   */
  private async handleCreditInput(
    chatId: number,
    userId: number,
    input: string,
  ): Promise<void> {
    try {
      await this.cacheManager.del(`waiting_credit:${userId}`);

      const amount = parseFloat(input.trim());

      if (isNaN(amount) || amount < 0) {
        await this.sendMessage(
          chatId,
          '❌ Số tiền không hợp lệ\\. Vui lòng nhập số >= 0\\.',
        );
        return;
      }

      const result = await this.alixpayControllerService.updateCredit(
        userId,
        amount,
      );

      if (result.success) {
        await this.sendMessage(chatId, `✅ ${result.message}`);
      } else {
        await this.sendMessage(chatId, `❌ ${result.message}`);
      }
    } catch (error) {
      this.logger.error('Error in handleCreditInput:', error);
      await this.sendMessage(chatId, '❌ Có lỗi xảy ra khi cập nhật credit!');
    }
  }

  /**
   * Xử lý input debit từ user
   */
  private async handleDebitInput(
    chatId: number,
    userId: number,
    input: string,
  ): Promise<void> {
    try {
      await this.cacheManager.del(`waiting_debit:${userId}`);

      const amount = parseFloat(input.trim());

      if (isNaN(amount) || amount < 0) {
        await this.sendMessage(
          chatId,
          '❌ Số tiền không hợp lệ\\. Vui lòng nhập số >= 0\\.',
        );
        return;
      }

      const result = await this.alixpayControllerService.updateDebit(
        userId,
        amount,
      );

      if (result.success) {
        await this.sendMessage(chatId, `✅ ${result.message}`);
      } else {
        await this.sendMessage(chatId, `❌ ${result.message}`);
      }
    } catch (error) {
      this.logger.error('Error in handleDebitInput:', error);
      await this.sendMessage(chatId, '❌ Có lỗi xảy ra khi cập nhật debit!');
    }
  }

  /**
   * Xử lý lệnh /deposit - Yêu cầu nhập username
   */
  private async handleDepositCommand(
    chatId: number,
    userId: number,
  ): Promise<void> {
    try {
      // Check admin permission
      const hasAdmin = await this.authService.hasPermission(
        userId,
        UserRole.ADMIN,
      );
      if (!hasAdmin) {
        await this.sendMessage(
          chatId,
          getMessage(BotMessages.ERROR_NO_PERMISSION),
        );
        return;
      }

      await this.cacheManager.set(
        `waiting_deposit_username:${userId}`,
        true,
        CACHE_TIMEOUT,
      );
      await this.sendMessage(
        chatId,
        '💰 *Xem Lịch Sử Giao Dịch*\n\nVui lòng nhập tên username của user cần xem lịch sử giao dịch \\(nạp tiền và rút từ quỹ tương trợ\\)\\.\n\n**Ví dụ:** `kien1`',
      );
    } catch (error) {
      this.logger.error('Error in handleDepositCommand:', error);
      await this.sendMessage(
        chatId,
        '❌ Có lỗi xảy ra khi bắt đầu xem lịch sử nạp tiền!',
      );
    }
  }

  /**
   * Xử lý input username từ user để xem lịch sử nạp tiền
   */
  private async handleDepositUsernameInput(
    chatId: number,
    userId: number,
    username: string,
  ): Promise<void> {
    try {
      await this.cacheManager.del(`waiting_deposit_username:${userId}`);

      const trimmedUsername = username.trim();
      if (!trimmedUsername) {
        await this.sendMessage(
          chatId,
          '❌ Username không được để trống\\. Vui lòng nhập lại\\.',
        );
        return;
      }

      // Gửi message đang xử lý
      await this.sendMessage(
        chatId,
        '⏳ Đang tìm kiếm lịch sử nạp tiền\\.\\.\\.',
      );

      // Lấy API URL và token từ config
      const adminApiUrl =
        this.configService.get<string>('ADMIN_API_URL') ||
        'https://admin-g9rkljtqgfcc.vinachain.io/v1/api';
      const adminApiToken =
        this.configService.get<string>('ADMIN_API_TOKEN') || '';

      if (!adminApiToken) {
        await this.sendMessage(
          chatId,
          '❌ Cấu hình ADMIN_API_TOKEN chưa được thiết lập\\. Vui lòng liên hệ admin\\.',
        );
        this.logger.error('ADMIN_API_TOKEN not configured');
        return;
      }

      // Gọi API
      const url = `${adminApiUrl}/admin/cards/management/users/deposits?keyword=${encodeURIComponent(trimmedUsername)}&limit=100&offset=0`;

      let response: Response;
      try {
        response = await fetch(url, {
          method: 'GET',
          headers: {
            Accept: 'application/json, text/plain, */*',
            Authorization: `Bearer ${adminApiToken}`,
            'Cache-Control': 'no-cache',
            'Content-Type': 'application/json',
          },
        });
      } catch (fetchError) {
        const errorMsg = `Lỗi kết nối API: ${(fetchError as Error).message}`;
        this.logger.error(errorMsg);
        await this.sendMessage(chatId, `❌ ${errorMsg}`);
        return;
      }

      if (!response.ok) {
        const errorMsg = `API trả về lỗi: ${response.status} ${response.statusText}`;
        this.logger.error(errorMsg);
        await this.sendMessage(chatId, `❌ ${errorMsg}`);
        return;
      }

      const data = await response.json();

      if (!data.success || !data.data) {
        await this.sendMessage(
          chatId,
          `❌ Không tìm thấy dữ liệu hoặc API trả về lỗi\\.`,
        );
        return;
      }

      const deposits = data.data.rows || [];
      const total = data.data.total || 0;

      if (deposits.length === 0) {
        await this.sendMessage(
          chatId,
          `📭 Không tìm thấy lịch sử giao dịch cho user: *${escapeMarkdownV2(trimmedUsername)}*\\.`,
        );
        return;
      }

      // Phân loại giao dịch: nạp và rút từ quỹ tương trợ
      const depositsList = deposits.filter(
        (d: any) => d.currency.toLowerCase() !== 'usdv',
      );
      const withdrawalsList = deposits.filter(
        (d: any) => d.currency.toLowerCase() === 'usdv',
      );

      // Format message
      let message = `💰 *Lịch Sử Giao Dịch*\n\n`;
      message += `👤 *User:* ${escapeMarkdownV2(trimmedUsername)}\n`;
      message += `📊 *Tổng số giao dịch:* ${total}\n`;
      message += `💵 *Nạp tiền:* ${depositsList.length} giao dịch\n`;
      message += `🏦 *Rút từ quỹ tương trợ:* ${withdrawalsList.length} giao dịch\n\n`;
      message += `━━━━━━━━━━━━━━━━━━━━\n\n`;

      // Hiển thị giao dịch nạp tiền
      if (depositsList.length > 0) {
        message += `💵 *NẠP TIỀN*\n\n`;
        depositsList.forEach((deposit: any, index: number) => {
          const date = new Date(deposit.createdAt).toLocaleString('vi-VN', {
            timeZone: 'Asia/Ho_Chi_Minh',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
          });

          message += `*Nạp ${index + 1}:*\n`;
          message += `📅 *Thời gian:* ${date}\n`;
          message += `💵 *Số tiền:* ${deposit.amount} ${deposit.currency.toUpperCase()}\n`;
          message += `🌐 *Network:* ${deposit.fromNetwork.toUpperCase()}\n`;
          message += `✅ *Trạng thái:* ${deposit.status}\n`;
          if (deposit.transactionId) {
            message += `🆔 *Transaction ID:* \`${deposit.transactionId}\`\n`;
          }
          if (deposit.email) {
            message += `📧 *Email:* ${escapeMarkdownV2(deposit.email)}\n`;
          }
          message += `\n`;
        });
        message += `━━━━━━━━━━━━━━━━━━━━\n\n`;
      }

      // Hiển thị giao dịch rút từ quỹ tương trợ
      if (withdrawalsList.length > 0) {
        message += `🏦 *RÚT TỪ QUỸ TƯƠNG TRỢ*\n\n`;
        withdrawalsList.forEach((withdrawal: any, index: number) => {
          const date = new Date(withdrawal.createdAt).toLocaleString('vi-VN', {
            timeZone: 'Asia/Ho_Chi_Minh',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
          });

          message += `*Rút ${index + 1}:*\n`;
          message += `📅 *Thời gian:* ${date}\n`;
          message += `💵 *Số tiền:* ${withdrawal.amount} ${withdrawal.currency.toUpperCase()}\n`;
          message += `🌐 *Network:* ${withdrawal.fromNetwork.toUpperCase()}\n`;
          message += `✅ *Trạng thái:* ${withdrawal.status}\n`;
          if (withdrawal.transactionId) {
            message += `🆔 *Transaction ID:* \`${withdrawal.transactionId}\`\n`;
          }
          if (withdrawal.email) {
            message += `📧 *Email:* ${escapeMarkdownV2(withdrawal.email)}\n`;
          }
          message += `\n`;
        });
      }

      // Gửi message (Telegram có giới hạn 4096 ký tự, nên có thể cần chia nhỏ)
      if (message.length > 4000) {
        // Chia thành nhiều message nếu quá dài
        const chunks = message.match(/[\s\S]{1,4000}/g) || [];
        for (const chunk of chunks) {
          await this.sendMessage(chatId, chunk);
        }
      } else {
        await this.sendMessage(chatId, message);
      }
    } catch (error) {
      this.logger.error('Error in handleDepositUsernameInput:', error);
      await this.sendMessage(
        chatId,
        '❌ Có lỗi xảy ra khi xem lịch sử nạp tiền!',
      );
    }
  }

  /**
   * Xử lý khi user chọn xem số tiền Transfi
   */
  private async handleTransfiViewBalance(
    chatId: number,
    userId: number,
  ): Promise<void> {
    try {
      const user = await this.authService.findByTelegramId(userId);
      if (!user) {
        await this.sendMessage(
          chatId,
          getMessage(BotMessages.ERROR_USER_NOT_FOUND),
        );
        return;
      }

      const result =
        await this.transfiHoldstationControllerService.handleViewBalance(
          chatId,
          userId,
        );

      if (result.success) {
        // Gửi message với HTML format (đơn giản và ổn định hơn MarkdownV2)
        try {
          await this.bot.sendMessage(chatId, result.message, {
            parse_mode: 'HTML',
            reply_markup: result.keyboard,
          });
        } catch (error) {
          // Nếu HTML fail, fallback sang plain text
          this.logger.warn(
            'Failed to send message with HTML, trying plain text:',
            error,
          );
          const plainText = result.message
            .replace(/<[^>]*>/g, '') // Remove HTML tags
            .replace(/&amp;/g, '&')
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>');
          await this.sendMessage(chatId, plainText);
          // Gửi keyboard riêng
          if (result.keyboard) {
            await this.bot.sendMessage(chatId, 'Chọn:', {
              reply_markup: result.keyboard,
            });
          }
        }
      } else {
        await this.sendMessage(chatId, result.message);
      }
    } catch (error) {
      this.logger.error('Error in handleTransfiViewBalance:', error);
      await this.sendMessage(chatId, getMessage(BotMessages.ERROR_GENERAL));
    }
  }

  /**
   * Xử lý khi user chọn nạp
   */
  private async handleTransfiTopup(
    chatId: number,
    userId: number,
  ): Promise<void> {
    try {
      // Kiểm tra quyền admin - chỉ admin mới được nạp tiền
      const hasPermission = await this.authService.hasPermission(
        userId,
        UserRole.ADMIN,
      );

      if (!hasPermission) {
        await this.sendMessage(
          chatId,
          getMessage(BotMessages.ERROR_NO_PERMISSION),
        );
        return;
      }

      const user = await this.authService.findByTelegramId(userId);
      if (!user) {
        await this.sendMessage(
          chatId,
          getMessage(BotMessages.ERROR_USER_NOT_FOUND),
        );
        return;
      }

      const result = await this.transfiHoldstationControllerService.handleTopup(
        chatId,
        userId,
      );

      if (result.success) {
        await this.sendMessageWithKeyboard(
          chatId,
          result.message,
          result.keyboard,
        );
      } else {
        await this.sendMessage(chatId, result.message);
      }
    } catch (error) {
      this.logger.error('Error in handleTransfiTopup:', error);
      await this.sendMessage(chatId, getMessage(BotMessages.ERROR_GENERAL));
    }
  }

  /**
   * Xử lý khi user chọn symbol
   */
  private async handleTransfiSymbolSelection(
    chatId: number,
    userId: number,
    symbol: string,
  ): Promise<void> {
    try {
      // Kiểm tra quyền admin - chỉ admin mới được nạp tiền
      const hasPermission = await this.authService.hasPermission(
        userId,
        UserRole.ADMIN,
      );

      if (!hasPermission) {
        await this.sendMessage(
          chatId,
          getMessage(BotMessages.ERROR_NO_PERMISSION),
        );
        return;
      }

      const user = await this.authService.findByTelegramId(userId);
      if (!user) {
        await this.sendMessage(
          chatId,
          getMessage(BotMessages.ERROR_USER_NOT_FOUND),
        );
        return;
      }

      const result =
        await this.transfiHoldstationControllerService.handleSymbolSelection(
          chatId,
          userId,
          symbol,
        );

      if (result.success) {
        await this.sendMessageWithKeyboard(
          chatId,
          result.message,
          result.keyboard,
        );
      } else {
        await this.sendMessage(chatId, result.message);
      }
    } catch (error) {
      this.logger.error('Error in handleTransfiSymbolSelection:', error);
      await this.sendMessage(chatId, getMessage(BotMessages.ERROR_GENERAL));
    }
  }

  /**
   * Xử lý khi user chọn network
   */
  private async handleTransfiNetworkSelection(
    chatId: number,
    userId: number,
    symbol: string,
    network: string,
  ): Promise<void> {
    try {
      // Kiểm tra quyền admin - chỉ admin mới được nạp tiền
      const hasPermission = await this.authService.hasPermission(
        userId,
        UserRole.ADMIN,
      );

      if (!hasPermission) {
        await this.sendMessage(
          chatId,
          getMessage(BotMessages.ERROR_NO_PERMISSION),
        );
        return;
      }

      const user = await this.authService.findByTelegramId(userId);
      if (!user) {
        await this.sendMessage(
          chatId,
          getMessage(BotMessages.ERROR_USER_NOT_FOUND),
        );
        return;
      }

      const result =
        await this.transfiHoldstationControllerService.handleNetworkSelection(
          chatId,
          userId,
          symbol,
          network,
        );

      if (result.success) {
        // Lưu walletAddress và cryptoTicker vào cache để dùng sau
        if (result.walletAddress && result.cryptoTicker) {
          await this.cacheManager.set(
            `transfi_wallet_info:${userId}`,
            {
              walletAddress: result.walletAddress,
              cryptoTicker: result.cryptoTicker,
            },
            10 * 60 * 1000, // TTL 10 phút
          );
        }

        await this.sendMessageWithKeyboard(
          chatId,
          result.message,
          result.keyboard,
        );
      } else {
        await this.sendMessage(chatId, result.message);
      }
    } catch (error) {
      this.logger.error('Error in handleTransfiNetworkSelection:', error);
      await this.sendMessage(chatId, getMessage(BotMessages.ERROR_GENERAL));
    }
  }

  /**
   * Xử lý khi user chọn số tiền
   */
  private async handleTransfiAmountSelection(
    chatId: number,
    userId: number,
    cryptoTicker: string,
    amount: number,
  ): Promise<void> {
    try {
      // Kiểm tra quyền admin - chỉ admin mới được nạp tiền
      const hasPermission = await this.authService.hasPermission(
        userId,
        UserRole.ADMIN,
      );

      if (!hasPermission) {
        await this.sendMessage(
          chatId,
          getMessage(BotMessages.ERROR_NO_PERMISSION),
        );
        return;
      }

      // Địa chỉ ví mặc định
      const sendersWalletAddress = TRANSFI_SENDERS_WALLET_ADDRESS;

      // Tạo prefund trực tiếp với giá trị mặc định
      const result =
        await this.transfiHoldstationControllerService.handleCreatePrefund(
          chatId,
          userId,
          cryptoTicker,
          amount,
          sendersWalletAddress,
        );

      if (result.success) {
        await this.sendMessageWithKeyboard(
          chatId,
          result.message,
          result.keyboard,
        );
      } else {
        await this.sendMessage(chatId, result.message);
      }
    } catch (error) {
      this.logger.error('Error in handleTransfiAmountSelection:', error);
      await this.sendMessage(chatId, getMessage(BotMessages.ERROR_GENERAL));
    }
  }

  /**
   * Xử lý khi user chọn "Số khác"
   */
  private async handleTransfiCustomAmount(
    chatId: number,
    userId: number,
    cryptoTicker: string,
  ): Promise<void> {
    try {
      // Kiểm tra quyền admin - chỉ admin mới được nạp tiền
      const hasPermission = await this.authService.hasPermission(
        userId,
        UserRole.ADMIN,
      );

      if (!hasPermission) {
        await this.sendMessage(
          chatId,
          getMessage(BotMessages.ERROR_NO_PERMISSION),
        );
        return;
      }

      // Lấy walletAddress từ cache
      const walletInfo = await this.cacheManager.get<{
        walletAddress: string;
        cryptoTicker: string;
      }>(`transfi_wallet_info:${userId}`);

      const walletAddress =
        walletInfo?.walletAddress || 'Không tìm thấy địa chỉ ví';

      // Lưu state vào cache
      await this.cacheManager.set(
        `transfi_custom_amount:${userId}`,
        { cryptoTicker },
        10 * 60 * 1000, // TTL 10 phút
      );

      // Tạo keyboard với nút copy
      const keyboard = KeyboardBuilder.buildCopyMultipleWalletsKeyboard(
        walletAddress,
        '📋 Sao chép địa chỉ ví',
        1,
        false,
      );

      await this.sendMessageWithKeyboard(
        chatId,
        `💵 *${escapeMarkdownV2('Nạp tiền')} \\- ${escapeMarkdownV2(cryptoTicker)}*\n\n` +
          `🔴 ${escapeMarkdownV2('Địa chỉ ví cần nạp')}:\n\`${escapeMarkdownV2(walletAddress)}\`\n\n` +
          `${escapeMarkdownV2('Vui lòng nhập số tiền bạn muốn nạp (chỉ nhập số, ví dụ: 3000)')}:`,
        keyboard,
      );
    } catch (error) {
      this.logger.error('Error in handleTransfiCustomAmount:', error);
      await this.sendMessage(chatId, getMessage(BotMessages.ERROR_GENERAL));
    }
  }

  /**
   * Xử lý khi user nhập số tiền custom
   */
  private async handleTransfiCustomAmountInput(
    chatId: number,
    userId: number,
    input: string,
    cryptoTicker: string,
  ): Promise<void> {
    try {
      // Kiểm tra quyền admin - chỉ admin mới được nạp tiền
      const hasPermission = await this.authService.hasPermission(
        userId,
        UserRole.ADMIN,
      );

      if (!hasPermission) {
        await this.sendMessage(
          chatId,
          getMessage(BotMessages.ERROR_NO_PERMISSION),
        );
        return;
      }

      // Xóa cache
      await this.cacheManager.del(`transfi_custom_amount:${userId}`);

      const amount = parseFloat(input.trim());

      if (isNaN(amount) || amount <= 0) {
        // Lấy walletAddress từ cache để hiển thị lại
        const walletInfo = await this.cacheManager.get<{
          walletAddress: string;
          cryptoTicker: string;
        }>(`transfi_wallet_info:${userId}`);

        const walletAddress =
          walletInfo?.walletAddress || 'Không tìm thấy địa chỉ ví';

        // Tạo keyboard với nút copy
        const keyboard = KeyboardBuilder.buildCopyMultipleWalletsKeyboard(
          walletAddress,
          '📋 Sao chép địa chỉ ví',
          1,
          false,
        );

        await this.sendMessageWithKeyboard(
          chatId,
          `💵 *${escapeMarkdownV2('Nạp tiền')} \\- ${escapeMarkdownV2(cryptoTicker)}*\n\n` +
            `🔴 ${escapeMarkdownV2('Địa chỉ ví cần nạp')}:\n\`${escapeMarkdownV2(walletAddress)}\`\n\n` +
            `❌ ${escapeMarkdownV2('Số tiền không hợp lệ. Vui lòng nhập số tiền lớn hơn 0.')}\n\n` +
            `${escapeMarkdownV2('Ví dụ')}: ${escapeMarkdownV2('3000')}`,
          keyboard,
        );
        // Khôi phục state để user có thể nhập lại
        await this.cacheManager.set(
          `transfi_custom_amount:${userId}`,
          { cryptoTicker },
          10 * 60 * 1000,
        );
        return;
      }

      // Địa chỉ ví mặc định
      const sendersWalletAddress = TRANSFI_SENDERS_WALLET_ADDRESS;

      // Tạo prefund trực tiếp với giá trị mặc định
      const result =
        await this.transfiHoldstationControllerService.handleCreatePrefund(
          chatId,
          userId,
          cryptoTicker,
          amount,
          sendersWalletAddress,
        );

      if (result.success) {
        await this.sendMessageWithKeyboard(
          chatId,
          result.message,
          result.keyboard,
        );
      } else {
        await this.sendMessage(chatId, result.message);
      }
    } catch (error) {
      this.logger.error('Error in handleTransfiCustomAmountInput:', error);
      await this.cacheManager.del(`transfi_custom_amount:${userId}`);
      await this.sendMessage(chatId, getMessage(BotMessages.ERROR_GENERAL));
    }
  }

  /**
   * Xử lý khi user nhập sendersWalletAddress
   */
  private async handleTransfiWalletInput(
    chatId: number,
    userId: number,
    input: string,
    cryptoTicker: string,
    amount: number,
  ): Promise<void> {
    try {
      // Xóa cache
      await this.cacheManager.del(`transfi_wallet:${userId}`);

      const sendersWalletAddress = input.trim();

      // Validate địa chỉ ví
      // Ethereum/BSC: 0x + 40 hex characters = 42 chars
      // Solana: Base58, thường 32-44 chars
      // Bitcoin: thường 26-35 chars
      // Chấp nhận địa chỉ có độ dài từ 26-50 ký tự hoặc bắt đầu với 0x và có 42 ký tự
      const isValidAddress =
        sendersWalletAddress &&
        ((sendersWalletAddress.startsWith('0x') &&
          sendersWalletAddress.length === 42) ||
          (sendersWalletAddress.length >= 26 &&
            sendersWalletAddress.length <= 50));

      // Lấy walletAddress từ cache để hiển thị lại
      const walletInfo = await this.cacheManager.get<{
        walletAddress: string;
        cryptoTicker: string;
      }>(`transfi_wallet_info:${userId}`);

      const walletAddress =
        walletInfo?.walletAddress || 'Không tìm thấy địa chỉ ví';

      if (!isValidAddress) {
        // Tạo keyboard với nút copy
        const keyboard = KeyboardBuilder.buildCopyMultipleWalletsKeyboard(
          walletAddress,
          '📋 Sao chép địa chỉ ví',
          1,
          false,
        );

        await this.sendMessageWithKeyboard(
          chatId,
          `💵 *${escapeMarkdownV2('Nạp tiền')} \\- ${escapeMarkdownV2(cryptoTicker)}*\n\n` +
            `🔴 ${escapeMarkdownV2('Địa chỉ ví cần nạp')}:\n\`${escapeMarkdownV2(walletAddress)}\`\n\n` +
            `${escapeMarkdownV2('Số tiền')}: ${escapeMarkdownV2(String(amount))} ${escapeMarkdownV2('USDT')}\n\n` +
            `❌ ${escapeMarkdownV2('Địa chỉ ví của bạn không hợp lệ. Vui lòng nhập lại.')}\n\n` +
            `${escapeMarkdownV2('Địa chỉ ví phải có độ dài hợp lệ (26-50 ký tự hoặc 0x + 40 ký tự hex).')}`,
          keyboard,
        );
        // Khôi phục state để user có thể nhập lại
        await this.cacheManager.set(
          `transfi_wallet:${userId}`,
          { cryptoTicker, amount },
          10 * 60 * 1000,
        );
        return;
      }

      // Tạo prefund
      const result =
        await this.transfiHoldstationControllerService.handleCreatePrefund(
          chatId,
          userId,
          cryptoTicker,
          amount,
          sendersWalletAddress,
        );

      if (result.success) {
        await this.sendMessageWithKeyboard(
          chatId,
          result.message,
          result.keyboard,
        );
      } else {
        await this.sendMessage(chatId, result.message);
      }
    } catch (error) {
      this.logger.error('Error in handleTransfiWalletInput:', error);
      await this.cacheManager.del(`transfi_wallet:${userId}`);
      await this.sendMessage(chatId, getMessage(BotMessages.ERROR_GENERAL));
    }
  }

  /**
   * Xử lý command /transfi_create_prefund
   */
  private async handleTransfiCreatePrefundCommand(
    chatId: number,
    userId: number,
    commandText?: string,
  ): Promise<void> {
    try {
      const user = await this.authService.findByTelegramId(userId);
      if (!user) {
        await this.sendMessage(
          chatId,
          getMessage(BotMessages.ERROR_USER_NOT_FOUND),
        );
        return;
      }

      // Parse command: /transficreateprefund <cryptoTicker> <amount>
      const parts = commandText?.split(' ').filter((p) => p) || [];
      if (parts.length < 3) {
        await this.sendMessage(
          chatId,
          '❌ Format không đúng. Vui lòng sử dụng:\n' +
            '/transficreateprefund <cryptoTicker> <số tiền>\n\n' +
            'Ví dụ:\n' +
            '/transficreateprefund USDTSOL 5000',
        );
        return;
      }

      const cryptoTicker = parts[1];
      const amount = parseFloat(parts[2]);

      if (isNaN(amount) || amount <= 0) {
        await this.sendMessage(
          chatId,
          '❌ Số tiền không hợp lệ. Vui lòng nhập số tiền lớn hơn 0.',
        );
        return;
      }

      // Địa chỉ ví mặc định
      const sendersWalletAddress = TRANSFI_SENDERS_WALLET_ADDRESS;

      const result =
        await this.transfiHoldstationControllerService.handleCreatePrefund(
          chatId,
          userId,
          cryptoTicker,
          amount,
          sendersWalletAddress,
        );

      if (result.success) {
        await this.sendMessageWithKeyboard(
          chatId,
          result.message,
          result.keyboard,
        );
      } else {
        await this.sendMessage(chatId, result.message);
      }
    } catch (error) {
      this.logger.error('Error in handleTransfiCreatePrefundCommand:', error);
      await this.sendMessage(chatId, getMessage(BotMessages.ERROR_GENERAL));
    }
  }

  /**
   * Xử lý callback khi user chọn partner để xem balance
   */
  private async handleViewPartnerCallback(
    chatId: number,
    userId: number,
    partnerName: string,
    callbackQueryId: string,
  ): Promise<void> {
    try {
      // Lấy thông tin user role
      const user = await this.authService.findByTelegramId(userId);
      const userRole = user?.role;

      // Gọi controller để xử lý
      const result =
        await this.buyCardControllerService.handleViewBuyCardForPartner(
          partnerName,
          userRole,
        );

      if (result.success) {
        await this.bot.answerCallbackQuery(callbackQueryId, {
          text: 'Đã tải thông tin balance',
          show_alert: false,
        });

        this.logger.log(
          `Partner callback keyboard: ${JSON.stringify(result.keyboard)}`,
        );
        await this.sendMessageWithKeyboard(
          chatId,
          result.message,
          result.keyboard,
        );
      } else {
        await this.bot.answerCallbackQuery(callbackQueryId, {
          text: result.message,
          show_alert: true,
        });
      }
    } catch (error) {
      this.logger.error('Error in handleViewPartnerCallback:', error);
      await this.bot.answerCallbackQuery(callbackQueryId, {
        text: 'Có lỗi xảy ra khi xem balance',
        show_alert: true,
      });
    }
  }

  /**
   * Xử lý từng bước tạo partner
   */
  private async handlePartnerCreationStep(
    chatId: number,
    userId: number,
    input: string,
    partnerData: any,
  ): Promise<void> {
    try {
      const { step, name, displayName } = partnerData;

      switch (step) {
        case 'name':
          // Validate tên ID
          if (!/^[a-zA-Z0-9_]+$/.test(input)) {
            await this.sendMessage(
              chatId,
              '❌ **Tên ID không hợp lệ!**\n\n' +
                'Tên ID chỉ được chứa chữ cái, số và dấu gạch dưới.\n' +
                '**Ví dụ:** `partner_a`, `vinachain_v2`\n\n' +
                'Vui lòng nhập lại:',
            );
            return;
          }

          // Kiểm tra tên đã tồn tại chưa
          const existingPartner =
            await this.partnerControllerService.getPartnerByName(input);
          if (existingPartner) {
            await this.sendMessage(
              chatId,
              `❌ **Tên ID "${input}" đã tồn tại!**\n\n` +
                'Vui lòng chọn tên ID khác:',
            );
            return;
          }

          // Chuyển sang bước 2
          await this.cacheManager.set(
            `adding_partner:${userId}`,
            { step: 'displayName', name: input },
            CACHE_TIMEOUT,
          );

          await this.sendMessage(
            chatId,
            '✅ **Bước 1 hoàn thành\\!**\n\n' +
              `**Tên ID:** \`${input}\`\n\n` +
              '**Bước 2/3: Nhập tên hiển thị**\n\n' +
              'Vui lòng nhập tên hiển thị cho partner \\(có thể có khoảng trắng và ký tự đặc biệt\\)\n\n' +
              '**Ví dụ:** `Partner A`, `Vinachain V2`, `New Partner`\n\n' +
              '💡 Tên này sẽ hiển thị cho user khi chọn partner\\.',
          );
          break;

        case 'displayName':
          // Validate tên hiển thị
          if (input.trim().length < 2) {
            await this.sendMessage(
              chatId,
              '❌ **Tên hiển thị quá ngắn!**\n\n' +
                'Tên hiển thị phải có ít nhất 2 ký tự.\n\n' +
                'Vui lòng nhập lại:',
            );
            return;
          }

          // Chuyển sang bước 3
          await this.cacheManager.set(
            `adding_partner:${userId}`,
            { step: 'walletAddress', name, displayName: input.trim() },
            CACHE_TIMEOUT,
          );

          await this.sendMessage(
            chatId,
            '✅ **Bước 2 hoàn thành\\!**\n\n' +
              `**Tên ID:** \`${name}\`\n` +
              `**Tên hiển thị:** ${displayName}\n\n` +
              '**Bước 3/3: Nhập địa chỉ ví**\n\n' +
              'Vui lòng nhập địa chỉ ví blockchain \\(bắt đầu với 0x\\)\n\n' +
              '**Ví dụ:** `0x1234567890abcdef1234567890abcdef12345678`\n\n' +
              '💡 Địa chỉ này sẽ được dùng để kiểm tra balance\\.',
          );
          break;

        case 'walletAddress':
          // Validate địa chỉ ví
          if (!/^0x[a-fA-F0-9]{40}$/.test(input)) {
            await this.sendMessage(
              chatId,
              '❌ **Địa chỉ ví không hợp lệ!**\n\n' +
                'Địa chỉ ví phải bắt đầu với 0x và có 40 ký tự hex.\n' +
                '**Ví dụ:** `0x1234567890abcdef1234567890abcdef12345678`\n\n' +
                'Vui lòng nhập lại:',
            );
            return;
          }

          // Tạo partner
          const result = await this.partnerControllerService.createPartner({
            name,
            displayName,
            walletAddress: input,
          });

          // Xóa cache
          await this.cacheManager.del(`adding_partner:${userId}`);

          if (result.success) {
            await this.sendMessage(
              chatId,
              '🎉 **Tạo partner thành công\\!**\n\n' +
                `**Tên ID:** \`${name}\`\n` +
                `**Tên hiển thị:** ${displayName}\n` +
                `**Địa chỉ ví:** \`${input}\`\n` +
                `**Token:** USDT \\(mặc định\\)\n` +
                `**Chain:** BSC \\(56\\)\n\n` +
                '✅ Partner đã được thêm vào hệ thống và sẵn sàng sử dụng\\!',
            );
          } else {
            await this.sendMessage(chatId, result.message);
          }
          break;

        default:
          await this.cacheManager.del(`adding_partner:${userId}`);
          await this.sendMessage(
            chatId,
            '❌ Có lỗi xảy ra trong quá trình tạo partner!',
          );
      }
    } catch (error) {
      this.logger.error('Error in handlePartnerCreationStep:', error);
      await this.cacheManager.del(`adding_partner:${userId}`);
      await this.sendMessage(chatId, '❌ Có lỗi xảy ra khi tạo partner!');
    }
  }
}
