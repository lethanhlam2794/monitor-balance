// Import các thư viện cần thiết
import { Injectable, Logger, Inject, forwardRef } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import type { Cache } from 'cache-manager';

// Import Telegram Bot API
import TelegramBot from 'node-telegram-bot-api';

// Import services
import { AuthService } from '../../auth/auth.service';
import { DiscordWebhookService } from '@shared/services/discord-webhook.service';
import { KeyboardBuilder } from '@shared/keyboard-builder';
import {
  getMessage,
  BotMessages,
  getRegularMessageResponse,
} from '@shared/enums/bot-messages.enum';

// Sử dụng type có sẵn từ node-telegram-bot-api
type TelegramMessage = TelegramBot.Message;

/**
 * Service core cho Telegram Bot
 * Quản lý initialization, event handlers, message routing, và sendMessage methods
 */
@Injectable()
export class BotCoreService {
  private readonly logger = new Logger(BotCoreService.name);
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
    this.logger.log('Telegram Bot initialized successfully');
  }

  /**
   * Thiết lập các event handlers cho bot
   */
  setupEventHandlers(
    handleMessage: (msg: TelegramMessage) => Promise<void>,
    handleCallbackQuery: (callbackQuery: TelegramBot.CallbackQuery) => Promise<void>,
  ): void {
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
      await handleMessage(msg);
    });

    // Xử lý callback query (inline keyboard)
    this.bot.on('callback_query', async (callbackQuery) => {
      await handleCallbackQuery(callbackQuery);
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

  /**
   * Xử lý message - routing đến command hoặc regular message
   */
  async handleMessage(
    msg: TelegramMessage,
    handleCommand: (msg: TelegramMessage) => Promise<void>,
    handleRegularMessage: (msg: TelegramMessage) => Promise<void>,
  ): Promise<void> {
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
        await handleCommand(msg);
      } else {
        // Xử lý message thường
        await handleRegularMessage(msg);
      }
    } catch (error) {
      this.logger.error('Error handling message:', error);
      await this.sendMessage(
        msg.chat.id,
        getMessage(BotMessages.ERROR_GENERAL),
      );
    }
  }

  /**
   * Gửi message với tự động thêm nút /help
   */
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

  /**
   * Gửi message với keyboard (MarkdownV2)
   */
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

  /**
   * Get bot instance (for advanced usage)
   */
  getBot(): TelegramBot {
    return this.bot;
  }
}

