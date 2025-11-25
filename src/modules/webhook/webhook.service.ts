import { Injectable, Logger, Inject, forwardRef } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import type { Cache } from 'cache-manager';
import { WebhookEvent } from './schemas/webhook-event.schema';
import { WebhookEventDto } from './dto/webhook-event.dto';
import { DiscordWebhookService } from '@shared/services/discord-webhook.service';
import {
  TransfiHoldstationService,
  TransfiBalanceItem,
} from '../transfi-holdstation/services/transfi-holdstation.service';
import { BotService } from '../bot-telegram/bot.service';
import { AuthService } from '../auth/auth.service';
import { UserRole } from '../auth/enums/user-role.enum';
import { escapeMarkdownV2 } from '@shared/message_builder';

/**
 * Webhook Service
 * Xử lý logic cho webhook events
 */
@Injectable()
export class WebhookService {
  private readonly logger = new Logger(WebhookService.name);

  constructor(
    @InjectModel(WebhookEvent.name)
    private webhookEventModel: Model<WebhookEvent>,
    private discordWebhook: DiscordWebhookService,
    private transfiService: TransfiHoldstationService,
    @Inject(forwardRef(() => BotService))
    private botService: BotService,
    @Inject(CACHE_MANAGER) private cacheManager: Cache,
    private authService: AuthService,
  ) {}

  /**
   * Xử lý webhook từ đối tác
   */
  async processWebhook(
    data: WebhookEventDto,
    headers: Record<string, string>,
    partnerName?: string,
  ): Promise<{ eventId: string; saved: boolean }> {
    try {
      // Xác định partnerId (ưu tiên query param, sau đó là orgId hoặc partnerId trong body)
      const partnerId =
        partnerName || data.orgId || data.partnerId || 'unknown';

      // Kiểm tra xem event đã tồn tại chưa (tránh duplicate)
      const existingEvent = await this.webhookEventModel.findOne({
        partnerId,
        eventId: data.eventId,
      });

      if (existingEvent) {
        this.logger.warn(
          `Duplicate webhook event: ${data.eventId} from partner ${partnerId}`,
        );
        return {
          eventId: data.eventId,
          saved: false,
        };
      }

      // Tạo webhook event document
      const webhookEvent = new this.webhookEventModel({
        partnerId,
        eventId: data.eventId,
        entityId: data.entityId,
        entityType: data.entityType,
        status: data.status,
        rawData: data, // Lưu toàn bộ raw data
        order: data.order || {},
        user: data.user || {},
        partnerContext: data.partnerContext || {},
        receivedAt: new Date(),
        processed: false,
        metadata: {
          headers: this.sanitizeHeaders(headers),
          receivedVia: 'webhook',
        },
      });

      // Lưu vào database
      const saved = await webhookEvent.save();

      this.logger.log(
        `Webhook event saved: ${saved.eventId} from partner ${partnerId} with status ${saved.status}`,
      );

      // Xử lý webhook dựa trên status (async, không block response)
      this.handleWebhookByStatus(saved).catch((error) => {
        this.logger.error(
          `Error handling webhook status: ${error.message}`,
          error,
        );
      });

      // Gửi audit webhook
      await this.discordWebhook.auditWebhook(
        'Webhook Received',
        `Received webhook from partner ${partnerId}`,
        {
          partnerId,
          eventId: saved.eventId,
          entityId: saved.entityId,
          status: saved.status,
          entityType: saved.entityType,
        },
      );

      return {
        eventId: saved.eventId,
        saved: true,
      };
    } catch (error) {
      this.logger.error('Error processing webhook:', error);
      throw error;
    }
  }

  /**
   * Xử lý webhook dựa trên status
   */
  private async handleWebhookByStatus(
    webhookEvent: WebhookEvent,
  ): Promise<void> {
    try {
      switch (webhookEvent.status) {
        case 'initiated':
          await this.handleInitiatedStatus(webhookEvent);
          break;

        case 'fund_settled':
          await this.handleFundSettledStatus(webhookEvent);
          break;

        case 'fund_failed':
          await this.handleFundFailedStatus(webhookEvent);
          break;

        default:
          this.logger.warn(
            `Unknown status: ${webhookEvent.status} for event ${webhookEvent.eventId}`,
          );
          // Vẫn đánh dấu là đã xử lý để không retry
          await this.markAsProcessed(String(webhookEvent._id));
      }
    } catch (error) {
      this.logger.error(
        `Error handling webhook status ${webhookEvent.status}:`,
        error,
      );
      // Đánh dấu lỗi nhưng vẫn mark as processed để tránh retry loop
      await this.markAsProcessed(String(webhookEvent._id), error.message);
    }
  }

  /**
   * Xử lý status: initiated
   * - Lấy số dư ban đầu và lưu vào cache để so sánh sau
   */
  private async handleInitiatedStatus(
    webhookEvent: WebhookEvent,
  ): Promise<void> {
    this.logger.log(
      `Processing initiated order: ${webhookEvent.entityId} from partner ${webhookEvent.partnerId}`,
    );

    try {
      // Lấy số dư ban đầu và lưu vào cache
      const initialBalance = await this.getAvailableBalance();
      if (initialBalance) {
        await this.cacheManager.set(
          `transfi_balance:${webhookEvent.partnerId}`,
          initialBalance,
          24 * 60 * 60 * 1000, // TTL 24 giờ
        );
        this.logger.log(
          `Initial balance saved: ${initialBalance.toFixed(2)} USDT for partner ${webhookEvent.partnerId}`,
        );
      }

      await this.discordWebhook.auditWebhook(
        'Order Initiated',
        `Order ${webhookEvent.entityId} has been initiated`,
        {
          partnerId: webhookEvent.partnerId,
          orderId: webhookEvent.entityId,
          eventId: webhookEvent.eventId,
          initialBalance,
        },
      );

      await this.markAsProcessed(String(webhookEvent._id));
    } catch (error) {
      this.logger.error('Error handling initiated:', error);
      await this.markAsProcessed(String(webhookEvent._id), error.message);
    }
  }

  /**
   * Xử lý status: fund_settled
   * - Lấy số dư hiện tại
   * - Trừ fiatAmount
   * - Gọi lại API để lấy số dư mới
   * - So sánh: nếu khác thì gửi tin nhắn conflict
   */
  private async handleFundSettledStatus(
    webhookEvent: WebhookEvent,
  ): Promise<void> {
    this.logger.log(
      `Processing settled order: ${webhookEvent.entityId} from partner ${webhookEvent.partnerId}`,
    );

    try {
      const fiatAmount = webhookEvent.order?.fiatAmount || 0;

      if (fiatAmount <= 0) {
        this.logger.warn(
          `Invalid fiatAmount: ${fiatAmount} for order ${webhookEvent.entityId}`,
        );
        await this.markAsProcessed(String(webhookEvent._id));
        return;
      }

      // Lấy số dư hiện tại
      const currentBalance = await this.getAvailableBalance();
      if (!currentBalance) {
        this.logger.error('Failed to get current balance');
        await this.markAsProcessed(
          String(webhookEvent._id),
          'Failed to get current balance',
        );
        return;
      }

      // Tính số dư dự kiến sau khi trừ
      const expectedBalance = currentBalance - fiatAmount;

      // Đợi một chút để đảm bảo API đã cập nhật
      await new Promise((resolve) => setTimeout(resolve, 2000));

      // Gọi lại API để lấy số dư mới
      const newBalance = await this.getAvailableBalance();
      if (!newBalance) {
        this.logger.error('Failed to get new balance after settlement');
        await this.markAsProcessed(
          String(webhookEvent._id),
          'Failed to get new balance',
        );
        return;
      }

      // So sánh số dư
      const tolerance = 0.01; // Cho phép sai số 0.01 USDT
      const isMatch = Math.abs(newBalance - expectedBalance) <= tolerance;

      if (!isMatch) {
        // Conflict số dư - gửi tin nhắn
        const conflictMessage =
          `⚠️ *${escapeMarkdownV2('Conflict số dư quỹ đối ứng nội địa')}*\n\n` +
          `${escapeMarkdownV2('Order ID')}: ${escapeMarkdownV2(webhookEvent.entityId)}\n` +
          `${escapeMarkdownV2('Số tiền đã chi')}: ${escapeMarkdownV2(String(fiatAmount))} ${escapeMarkdownV2(webhookEvent.order?.fiatTicker || 'EUR')}\n` +
          `${escapeMarkdownV2('Số dư trước khi trừ')}: ${escapeMarkdownV2(currentBalance.toFixed(2))} ${escapeMarkdownV2('USDT')}\n` +
          `${escapeMarkdownV2('Số dư dự kiến')}: ${escapeMarkdownV2(expectedBalance.toFixed(2))} ${escapeMarkdownV2('USDT')}\n` +
          `${escapeMarkdownV2('Số dư thực tế')}: ${escapeMarkdownV2(newBalance.toFixed(2))} ${escapeMarkdownV2('USDT')}\n` +
          `${escapeMarkdownV2('Chênh lệch')}: ${escapeMarkdownV2((newBalance - expectedBalance).toFixed(2))} ${escapeMarkdownV2('USDT')}`;

        await this.sendConflictNotification(conflictMessage, webhookEvent);
      } else {
        // Số dư khớp - lưu lại để dùng cho webhook tiếp theo
        await this.cacheManager.set(
          `transfi_balance:${webhookEvent.partnerId}`,
          newBalance,
          24 * 60 * 60 * 1000, // TTL 24 giờ
        );

        this.logger.log(
          `Balance matched: ${newBalance.toFixed(2)} USDT for order ${webhookEvent.entityId}`,
        );
      }

      // Gửi thông báo thành công
      await this.discordWebhook.auditWebhook(
        'Order Settled',
        `Order ${webhookEvent.entityId} has been settled`,
        {
          partnerId: webhookEvent.partnerId,
          orderId: webhookEvent.entityId,
          eventId: webhookEvent.eventId,
          fiatAmount,
          currentBalance,
          expectedBalance,
          newBalance,
          isMatch,
        },
      );

      await this.markAsProcessed(String(webhookEvent._id));
    } catch (error) {
      this.logger.error('Error handling fund_settled:', error);
      await this.markAsProcessed(String(webhookEvent._id), error.message);
    }
  }

  /**
   * Xử lý status: fund_failed
   * - Gọi lại API để lấy số dư
   * - So sánh với số dư ban đầu (lúc khởi tạo)
   * - Nếu khác thì gửi tin nhắn conflict
   */
  private async handleFundFailedStatus(
    webhookEvent: WebhookEvent,
  ): Promise<void> {
    this.logger.warn(
      `Processing failed order: ${webhookEvent.entityId} from partner ${webhookEvent.partnerId}`,
    );

    try {
      // Lấy số dư ban đầu từ cache (lúc khởi tạo)
      const initialBalance = await this.cacheManager.get<number>(
        `transfi_balance:${webhookEvent.partnerId}`,
      );

      if (!initialBalance) {
        this.logger.warn(
          `No initial balance found for partner ${webhookEvent.partnerId}, skipping comparison`,
        );
        // Vẫn gửi thông báo lỗi nhưng không so sánh
        await this.discordWebhook.auditWebhook(
          'Order Failed',
          `Order ${webhookEvent.entityId} has failed`,
          {
            partnerId: webhookEvent.partnerId,
            orderId: webhookEvent.entityId,
            eventId: webhookEvent.eventId,
            order: webhookEvent.order,
            failureCode: webhookEvent.order?.failureCode,
            failureMessage: webhookEvent.order?.failureMessage,
            note: 'No initial balance found for comparison',
          },
        );
        await this.markAsProcessed(String(webhookEvent._id));
        return;
      }

      // Đợi một chút để đảm bảo API đã cập nhật
      await new Promise((resolve) => setTimeout(resolve, 2000));

      // Gọi lại API để lấy số dư hiện tại
      const currentBalance = await this.getAvailableBalance();
      if (!currentBalance) {
        this.logger.error('Failed to get current balance');
        await this.markAsProcessed(
          String(webhookEvent._id),
          'Failed to get current balance',
        );
        return;
      }

      // So sánh với số dư ban đầu
      const tolerance = 0.01; // Cho phép sai số 0.01 USDT
      const isMatch = Math.abs(currentBalance - initialBalance) <= tolerance;

      if (!isMatch) {
        // Conflict số dư - gửi tin nhắn
        const conflictMessage =
          `⚠️ *${escapeMarkdownV2('Conflict số dư quỹ đối ứng nội địa')}*\n\n` +
          `${escapeMarkdownV2('Order ID')}: ${escapeMarkdownV2(webhookEvent.entityId)} \\(${escapeMarkdownV2('Failed')}\\)\n` +
          `${escapeMarkdownV2('Số dư ban đầu')}: ${escapeMarkdownV2(initialBalance.toFixed(2))} ${escapeMarkdownV2('USDT')}\n` +
          `${escapeMarkdownV2('Số dư hiện tại')}: ${escapeMarkdownV2(currentBalance.toFixed(2))} ${escapeMarkdownV2('USDT')}\n` +
          `${escapeMarkdownV2('Chênh lệch')}: ${escapeMarkdownV2((currentBalance - initialBalance).toFixed(2))} ${escapeMarkdownV2('USDT')}\n\n` +
          `${escapeMarkdownV2('Lỗi')}: ${escapeMarkdownV2(webhookEvent.order?.failureCode || 'N/A')}\n` +
          `${escapeMarkdownV2('Thông báo')}: ${escapeMarkdownV2(webhookEvent.order?.failureMessage || 'N/A')}`;

        await this.sendConflictNotification(conflictMessage, webhookEvent);
      } else {
        this.logger.log(
          `Balance matched initial: ${currentBalance.toFixed(2)} USDT for failed order ${webhookEvent.entityId}`,
        );
      }

      // Gửi thông báo lỗi
      await this.discordWebhook.auditWebhook(
        'Order Failed',
        `Order ${webhookEvent.entityId} has failed`,
        {
          partnerId: webhookEvent.partnerId,
          orderId: webhookEvent.entityId,
          eventId: webhookEvent.eventId,
          order: webhookEvent.order,
          failureCode: webhookEvent.order?.failureCode,
          failureMessage: webhookEvent.order?.failureMessage,
          initialBalance,
          currentBalance,
          isMatch,
        },
      );

      await this.markAsProcessed(String(webhookEvent._id));
    } catch (error) {
      this.logger.error('Error handling fund_failed:', error);
      await this.markAsProcessed(String(webhookEvent._id), error.message);
    }
  }

  /**
   * Đánh dấu webhook event đã được xử lý
   */
  private async markAsProcessed(
    eventId: string,
    error?: string,
  ): Promise<void> {
    await this.webhookEventModel.findByIdAndUpdate(eventId, {
      processed: true,
      processedAt: new Date(),
      ...(error && { processingError: error }),
    });
  }

  /**
   * Làm sạch headers trước khi lưu (loại bỏ sensitive data)
   */
  private sanitizeHeaders(
    headers: Record<string, string>,
  ): Record<string, string> {
    const sanitized = { ...headers };
    // Loại bỏ sensitive headers
    delete sanitized.authorization;
    delete sanitized.cookie;
    delete sanitized['x-api-key'];
    return sanitized;
  }

  /**
   * Lấy webhook events theo điều kiện (cho admin/debug)
   */
  async getWebhookEvents(filters: {
    partnerId?: string;
    status?: string;
    entityId?: string;
    limit?: number;
    skip?: number;
  }): Promise<WebhookEvent[]> {
    const query: any = {};

    if (filters.partnerId) {
      query.partnerId = filters.partnerId;
    }

    if (filters.status) {
      query.status = filters.status;
    }

    if (filters.entityId) {
      query.entityId = filters.entityId;
    }

    return this.webhookEventModel
      .find(query)
      .sort({ receivedAt: -1 })
      .limit(filters.limit || 50)
      .skip(filters.skip || 0)
      .exec();
  }

  /**
   * Lấy webhook event theo eventId
   */
  async getWebhookEventByEventId(
    partnerId: string,
    eventId: string,
  ): Promise<WebhookEvent | null> {
    return this.webhookEventModel.findOne({ partnerId, eventId }).exec();
  }

  /**
   * Lấy số dư khả dụng từ Transfi API
   * Số dư khả dụng = totalAvailablePrefundingBalance + totalPayoutInTransitBalance
   */
  private async getAvailableBalance(): Promise<number | null> {
    try {
      const result = await this.transfiService.getBalance();
      if (!result.success || !result.data || !result.data.balance) {
        return null;
      }

      const balance = result.data.balance[0] as TransfiBalanceItem;
      if (!balance) {
        return null;
      }

      return (
        balance.totalAvailablePrefundingBalance +
        balance.totalPayoutInTransitBalance
      );
    } catch (error) {
      this.logger.error('Error getting available balance:', error);
      return null;
    }
  }

  /**
   * Gửi thông báo conflict số dư đến admin qua Telegram
   */
  private async sendConflictNotification(
    message: string,
    webhookEvent: WebhookEvent,
  ): Promise<void> {
    try {
      // Gửi đến Discord
      await this.discordWebhook.auditWebhook(
        'Balance Conflict Alert',
        message,
        {
          partnerId: webhookEvent.partnerId,
          orderId: webhookEvent.entityId,
          eventId: webhookEvent.eventId,
          status: webhookEvent.status,
          rawData: webhookEvent.rawData,
        },
      );

      // Gửi đến Telegram admin users
      try {
        const adminUsers = await this.authService.getUsersByRole(
          UserRole.ADMIN,
        );
        const devUsers = await this.authService.getUsersByRole(UserRole.DEV);

        const allAdmins = [...adminUsers, ...devUsers];

        for (const admin of allAdmins) {
          try {
            // Gửi với MarkdownV2 format
            await this.botService.sendMessageWithKeyboard(
              admin.telegramId,
              message,
            );
          } catch (error) {
            this.logger.error(
              `Failed to send conflict message to admin ${admin.telegramId}:`,
              error,
            );
          }
        }

        this.logger.log(
          `Sent conflict notification to ${allAdmins.length} admin(s)`,
        );
      } catch (error) {
        this.logger.error('Error sending Telegram notifications:', error);
      }

      this.logger.warn(`Balance conflict detected: ${message}`);
    } catch (error) {
      this.logger.error('Error sending conflict notification:', error);
    }
  }
}
