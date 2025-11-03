import { Injectable, Logger, Inject, forwardRef } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { ReminderService } from '../../balance-bsc/services/reminder.service';
import { BotService } from '../../bot-telegram/bot.service';
import { ConfigService } from '@nestjs/config';
import { MessageBuilder } from '@shared/message_builder';
import { getMessage, BotMessages } from '@shared/enums/bot-messages.enum';
import { DiscordWebhookService } from '@shared/services/discord-webhook.service';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import type { Cache } from 'cache-manager';
import { PartnerControllerService } from '../../balance-bsc/controllers/partner.controller';
import { ethers } from 'ethers';

@Injectable()
export class BalanceMonitoringService {
  private readonly logger = new Logger(BalanceMonitoringService.name);
  private readonly ADDRESS_BUY_CARD: string;
  private readonly CONTRACT_ADDRESS_USDT: string;
  private apiErrorCount = 0;
  private lastApiErrorTime: Date | null = null;
  private readonly provider: ethers.providers.JsonRpcProvider;
  private readonly USDT_ABI = [
    'function balanceOf(address) view returns (uint256)',
  ];

  constructor(
    private reminderService: ReminderService,
    @Inject(forwardRef(() => BotService))
    private botService: BotService,
    private configService: ConfigService,
    private discordWebhookService: DiscordWebhookService,
    @Inject(CACHE_MANAGER) private cacheManager: Cache,
    private partnerControllerService: PartnerControllerService,
  ) {
    this.ADDRESS_BUY_CARD =
      this.configService.get<string>('ADDRESS_BUY_CARD') || '';
    this.CONTRACT_ADDRESS_USDT =
      this.configService.get<string>('CONTRACT_ADDRESS_USDT') || '';
    if (!this.ADDRESS_BUY_CARD || !this.CONTRACT_ADDRESS_USDT) {
      this.logger.error(
        'Missing ADDRESS_BUY_CARD or CONTRACT_ADDRESS_USDT environment variables. Balance monitoring will not function.',
      );
    }
    // Khởi tạo provider cho ethers.js
    const RPC = 'https://bsc-dataseed.bnbchain.org';
    this.provider = new ethers.providers.JsonRpcProvider(RPC);
  }

  @Cron(CronExpression.EVERY_30_MINUTES)
  async handleCron() {
    // Kiểm tra nếu API bị block quá nhiều lần
    if (this.shouldSkipMonitoring()) {
      this.logger.debug('Skipping monitoring due to API issues...');
      return;
    }

    this.logger.debug('Fetching balance for all active partners...');

    try {
      // Lấy tất cả partner active
      const allPartnersFromDB =
        await this.partnerControllerService.getAllPartners();
      const partners = allPartnersFromDB.filter((partner) => partner.isActive);

      // Thêm default Buy Card nếu có
      const allPartners = [...partners];
      if (this.ADDRESS_BUY_CARD && this.CONTRACT_ADDRESS_USDT) {
        allPartners.push({
          name: 'default',
          displayName: 'Buy Card Fund',
          walletAddress: this.ADDRESS_BUY_CARD,
          contractAddress: this.CONTRACT_ADDRESS_USDT,
          chainId: 56,
          tokenSymbol: 'USDT',
          tokenDecimals: 18,
        } as any);
      }

      // Quét balance cho từng partner
      for (const partner of allPartners) {
        try {
          // Sử dụng ethers.js cho tất cả partners
          const balanceInfo = await this.getBalanceWithEthers(
            partner.walletAddress,
            partner.contractAddress,
          );

          if (balanceInfo) {
            this.logger.log(
              `Balance fetched for ${partner.displayName}: ${balanceInfo.balanceFormatted} ${balanceInfo.symbol}`,
            );

            // Lưu balance vào Redis với key riêng cho từng partner
            const cacheKey =
              partner.name === 'default'
                ? 'buy_card_balance'
                : `partner_balance_${partner.name}`;

            await this.cacheManager.set(
              cacheKey,
              {
                ...balanceInfo,
                partnerName: partner.name,
                partnerDisplayName: partner.displayName,
              },
              35 * 60 * 1000, // TTL 35 phút
            );

            // Lên lịch gửi thông báo sau 5 phút cho partner này
            setTimeout(
              async () => {
                await this.sendNotificationsToUsers(balanceInfo, partner.name);
              },
              5 * 60 * 1000, // 5 phút
            );
          } else {
            this.logger.warn(
              `Failed to fetch balance for ${partner.displayName}`,
            );
          }
        } catch (error) {
          this.logger.error(
            `Error fetching balance for ${partner.displayName}:`,
            error,
          );
        }
      }

      // Reset error count khi thành công
      this.apiErrorCount = 0;
    } catch (error) {
      this.logger.error('Error in cron job:', error);
      // Tăng error count khi thất bại
      this.apiErrorCount++;
      this.lastApiErrorTime = new Date();

      // Nếu có quá nhiều lỗi liên tiếp, gửi Discord notification
      if (this.apiErrorCount >= 3) {
        await this.sendDiscordErrorNotification();
      }
    }
  }

  /**
   * Gửi thông báo cho tất cả users có reminder active cho partner cụ thể
   */
  private async sendNotificationsToUsers(
    balanceInfo: any,
    partnerName?: string,
  ): Promise<void> {
    try {
      this.logger.debug('Sending notifications to users...');
      const activeReminders = await this.reminderService.getActiveReminders();

      for (const reminder of activeReminders) {
        // Chỉ gửi thông báo cho reminder của partner này (hoặc default nếu không có partnerName)
        const reminderPartner = reminder.partnerName || null;
        const currentPartner = partnerName || null;

        if (reminderPartner !== currentPartner) {
          continue; // Bỏ qua reminder không thuộc partner này
        }

        const balance = parseFloat(balanceInfo.balanceFormatted);

        if (balance < reminder.threshold) {
          const alertMessage = this.buildBalanceAlertMessage(
            balanceInfo.address,
            balanceInfo.symbol,
            balanceInfo.balanceFormatted,
            reminder.threshold,
            partnerName,
          );

          await this.botService.sendMessage(reminder.telegramId, alertMessage);
          await this.reminderService.updateLastChecked(
            reminder.telegramId,
            balanceInfo.balanceFormatted,
          );

          this.logger.warn(
            `Alert sent to user ${reminder.telegramId} for ${partnerName || 'default'}: Balance (${balanceInfo.balanceFormatted}) below threshold (${reminder.threshold})`,
          );
        } else {
          this.logger.log(
            `Balance for user ${reminder.telegramId} (${partnerName || 'default'}) is ${balanceInfo.balanceFormatted}, which is above threshold ${reminder.threshold}. No alert sent.`,
          );
        }
      }
    } catch (error) {
      this.logger.error('Error sending notifications to users:', error);
    }
  }

  private async checkAndSendAlert(
    telegramId: number,
    threshold: number,
  ): Promise<any> {
    if (!this.ADDRESS_BUY_CARD || !this.CONTRACT_ADDRESS_USDT) {
      this.logger.error(
        `Cannot check balance for user ${telegramId}: Missing environment variables.`,
      );
      await this.botService.sendMessage(
        telegramId,
        getMessage(BotMessages.ERROR_MISSING_ADDRESS_BUY_CARD),
      );
      return;
    }

    // Sử dụng ethers.js để lấy balance trực tiếp từ blockchain
    const balanceInfo = await this.getBalanceWithEthers(
      this.ADDRESS_BUY_CARD,
      this.CONTRACT_ADDRESS_USDT,
    );

    if (balanceInfo && parseFloat(balanceInfo.balanceFormatted) < threshold) {
      const alertMessage = this.buildBalanceAlertMessage(
        this.ADDRESS_BUY_CARD,
        balanceInfo.symbol,
        balanceInfo.balanceFormatted,
        threshold,
      );
      await this.botService.sendMessage(telegramId, alertMessage);
      this.logger.warn(
        `Alert sent to user ${telegramId}: Balance (${balanceInfo.balanceFormatted}) below threshold (${threshold})`,
      );
    } else if (!balanceInfo) {
      // Chỉ log error nếu không phải lỗi API tạm thời
      this.logger.warn(
        `Failed to fetch balance for user ${telegramId} - API may be temporarily unavailable`,
      );
      // Không gửi message cho user khi API bị block
      // await this.botService.sendMessage(telegramId, getMessage(BotMessages.ERROR_BALANCE_FETCH_FAILED));
    } else {
      this.logger.log(
        `Balance for user ${telegramId} is ${balanceInfo.balanceFormatted}, which is above threshold ${threshold}. No alert sent.`,
      );
    }

    return balanceInfo;
  }

  private buildBalanceAlertMessage(
    walletAddress: string,
    symbol: string,
    balance: string,
    threshold: number,
    partnerName?: string,
  ): string {
    const title = partnerName
      ? `**🚨 Cảnh báo ${partnerName}!**`
      : '**🚨 Cảnh báo Buy Card!**';
    return `${title}

**Địa chỉ ví:** \`${walletAddress}\`
**Số dư hiện tại:** ${balance} ${symbol}
**Ngưỡng cảnh báo:** ${threshold} ${symbol}

Số dư đã xuống dưới ngưỡng đã đặt.`;
  }

  /**
   * Lấy balance bằng ethers.js trực tiếp từ blockchain
   */
  private async getBalanceWithEthers(
    walletAddress: string,
    contractAddress: string,
  ): Promise<any> {
    try {
      const usdtContract = new ethers.Contract(
        contractAddress,
        this.USDT_ABI,
        this.provider,
      );

      const rawBalance = await usdtContract.balanceOf(walletAddress);
      const balanceFormatted = ethers.utils.formatUnits(rawBalance, 18);

      return {
        address: walletAddress,
        contractAddress,
        balance: rawBalance.toString(),
        balanceFormatted,
        symbol: 'USDT',
        decimals: 18,
      };
    } catch (error) {
      this.logger.error(
        `Error fetching balance with ethers for ${walletAddress}:`,
        error,
      );
      return null;
    }
  }

  /**
   * Kiểm tra có nên skip monitoring không
   * Skip nếu API bị lỗi quá nhiều lần liên tiếp
   */
  private shouldSkipMonitoring(): boolean {
    // Nếu có quá 5 lỗi liên tiếp trong 10 phút, skip monitoring
    if (this.apiErrorCount >= 5) {
      const now = new Date();
      const timeSinceLastError = this.lastApiErrorTime
        ? (now.getTime() - this.lastApiErrorTime.getTime()) / (1000 * 60)
        : 0;

      // Nếu đã qua 10 phút kể từ lỗi cuối, reset counter
      if (timeSinceLastError > 10) {
        this.apiErrorCount = 0;
        this.lastApiErrorTime = null;
        return false;
      }

      return true;
    }

    return false;
  }

  /**
   * Gửi Discord notification khi API bị lỗi
   */
  private async sendDiscordErrorNotification(): Promise<void> {
    try {
      // Lấy danh sách active reminders
      const activeReminders = await this.reminderService.getActiveReminders();

      // Lấy thông tin API keys
      const primaryApiKey =
        this.configService.get<string>('ETHERSCAN_API_KEY') || '';
      const fallbackApiKey =
        this.configService.get<string>('ETHERSCAN_API_KEY_2') || '';

      // Chuẩn bị thông tin user
      const affectedUsers = activeReminders.map((reminder) => ({
        telegramId: reminder.telegramId,
        threshold: reminder.threshold,
        intervalMinutes: reminder.intervalMinutes,
        lastCheckedAt: reminder.lastCheckedAt,
        alertCount: reminder.alertCount,
      }));

      await this.discordWebhookService.sendApiErrorNotification({
        primaryApiKey,
        fallbackApiKey,
        errorMessage: 'Both primary and fallback API keys failed',
        affectedUsers,
        timestamp: new Date(),
      });

      this.logger.log('Discord error notification sent');
    } catch (error) {
      this.logger.error('Failed to send Discord error notification:', error);
    }
  }
}
