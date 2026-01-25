// Import các thư viện cần thiết
import { Injectable, Logger, Inject } from '@nestjs/common';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import type { Cache } from 'cache-manager';

// Import services
import { AuthService } from '../../auth/auth.service';
import { PartnerControllerService } from '../../balance-bsc/controllers/partner.controller';
import { AlixpayControllerService } from '../../alixpay/controllers/alixpay.controller';
import { BuyCardControllerService } from '../../balance-bsc/controllers/buy-card.controller';
import { getMessage, BotMessages } from '@shared/enums/bot-messages.enum';
import { UserRole } from '../../auth/enums/user-role.enum';
import { BotCoreService } from './bot-core.service';

// Constants
const CACHE_TIMEOUT = 5 * 60 * 1000; // 5 minutes

/**
 * Service xử lý các admin commands
 */
@Injectable()
export class BotAdminService {
  private readonly logger = new Logger(BotAdminService.name);

  constructor(
    private authService: AuthService,
    private partnerControllerService: PartnerControllerService,
    private alixpayControllerService: AlixpayControllerService,
    private buyCardControllerService: BuyCardControllerService,
    @Inject(CACHE_MANAGER) private cacheManager: Cache,
    private botCoreService: BotCoreService,
  ) {}

  /**
   * Handle /admin command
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

    await this.botCoreService.sendMessage(chatId, getMessage(BotMessages.ADMIN_PANEL));
  }

  /**
   * Handle /spam command - Spam call API Buy Card (Dev only)
   */
  async handleSpamCommand(
    chatId: number,
    userId: number,
    messageText?: string,
  ): Promise<void> {
    try {
      const user = await this.authService.findByTelegramId(userId);
      if (!user || user.role !== UserRole.DEV) {
        await this.botCoreService.sendMessage(
          chatId,
          '❌ Chỉ có Developer mới được sử dụng lệnh này!',
        );
        return;
      }

      const args = messageText?.split(' ').slice(1) || [];
      const count = parseInt(args[0]) || 10;
      const delay = parseInt(args[1]) || 1000;

      if (count > 100) {
        await this.botCoreService.sendMessage(
          chatId,
          '❌ Số lần spam không được vượt quá 100!',
        );
        return;
      }

      if (delay < 100) {
        await this.botCoreService.sendMessage(
          chatId,
          '❌ Delay không được nhỏ hơn 100ms!',
        );
        return;
      }

      await this.botCoreService.sendMessage(
        chatId,
        `🚀 Bắt đầu spam API Buy Card...\n` +
          `📊 Số lần: ${count}\n` +
          `⏱️ Delay: ${delay}ms\n` +
          `⏰ Bắt đầu lúc: ${new Date().toLocaleString('vi-VN')}`,
      );

      let successCount = 0;
      let errorCount = 0;
      const startTime = Date.now();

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
            `Spam call ${i}/${count}: Error - ${(error as Error).message}`,
          );
        }

        if (i < count) {
          await new Promise((resolve) => setTimeout(resolve, delay));
        }
      }

      const endTime = Date.now();
      const totalTime = endTime - startTime;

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

      await this.botCoreService.sendMessage(chatId, resultMessage);
    } catch (error) {
      this.logger.error('Error in handleSpamCommand:', error);
      await this.botCoreService.sendMessage(
        chatId,
        '❌ Có lỗi xảy ra khi thực hiện spam command!',
      );
    }
  }

  /**
   * Handle /partners command
   */
  async handlePartnersCommand(
    chatId: number,
    userId: number,
  ): Promise<void> {
    try {
      const hasAdmin = await this.authService.hasPermission(
        userId,
        UserRole.ADMIN,
      );
      if (!hasAdmin) {
        await this.botCoreService.sendMessage(
          chatId,
          getMessage(BotMessages.ERROR_NO_PERMISSION),
        );
        return;
      }

      const result =
        await this.partnerControllerService.handlePartnersCommand();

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
      this.logger.error('Error in handlePartnersCommand:', error);
      await this.botCoreService.sendMessage(
        chatId,
        '❌ Có lỗi xảy ra khi xử lý lệnh partners!',
      );
    }
  }

  /**
   * Handle /add_partner command - Bắt đầu flow tạo partner từng bước
   */
  async handleAddPartnerCommand(
    chatId: number,
    userId: number,
    messageText?: string,
  ): Promise<void> {
    try {
      const hasAdmin = await this.authService.hasPermission(
        userId,
        UserRole.ADMIN,
      );
      if (!hasAdmin) {
        await this.botCoreService.sendMessage(
          chatId,
          getMessage(BotMessages.ERROR_NO_PERMISSION),
        );
        return;
      }

      await this.cacheManager.set(
        `adding_partner:${userId}`,
        { step: 'name' },
        CACHE_TIMEOUT,
      );

      await this.botCoreService.sendMessage(
        chatId,
        '🆕 **Thêm Partner Mới**\n\n' +
          '**Bước 1/3: Nhập tên ID của partner**\n\n' +
          'Vui lòng nhập tên ID cho partner \\(không có khoảng trắng, chỉ chữ cái, số và dấu gạch dưới\\)\n\n' +
          '**Ví dụ:** `partner_a`, `vinachain_v2`, `new_partner`\n\n' +
          '💡 Tên này sẽ được dùng làm ID duy nhất cho partner\\.',
      );
    } catch (error) {
      this.logger.error('Error in handleAddPartnerCommand:', error);
      await this.botCoreService.sendMessage(
        chatId,
        '❌ Có lỗi xảy ra khi bắt đầu tạo partner!',
      );
    }
  }

  /**
   * Handle /edit_partner command
   */
  async handleEditPartnerCommand(
    chatId: number,
    userId: number,
    messageText?: string,
  ): Promise<void> {
    try {
      const hasAdmin = await this.authService.hasPermission(
        userId,
        UserRole.ADMIN,
      );
      if (!hasAdmin) {
        await this.botCoreService.sendMessage(
          chatId,
          getMessage(BotMessages.ERROR_NO_PERMISSION),
        );
        return;
      }

      const result =
        await this.partnerControllerService.handleEditPartnerCommand(
          messageText,
        );

      await this.botCoreService.sendMessage(chatId, result.message);
    } catch (error) {
      this.logger.error('Error in handleEditPartnerCommand:', error);
      await this.botCoreService.sendMessage(
        chatId,
        '❌ Có lỗi xảy ra khi xử lý lệnh edit_partner!',
      );
    }
  }

  /**
   * Handle /delete_partner command
   */
  async handleDeletePartnerCommand(
    chatId: number,
    userId: number,
    messageText?: string,
  ): Promise<void> {
    try {
      const hasAdmin = await this.authService.hasPermission(
        userId,
        UserRole.ADMIN,
      );
      if (!hasAdmin) {
        await this.botCoreService.sendMessage(
          chatId,
          getMessage(BotMessages.ERROR_NO_PERMISSION),
        );
        return;
      }

      const result =
        await this.partnerControllerService.handleDeletePartnerCommand(
          messageText,
        );

      await this.botCoreService.sendMessage(chatId, result.message);
    } catch (error) {
      this.logger.error('Error in handleDeletePartnerCommand:', error);
      await this.botCoreService.sendMessage(
        chatId,
        '❌ Có lỗi xảy ra khi xử lý lệnh delete_partner!',
      );
    }
  }

  /**
   * Handle /clear_cache command
   */
  async handleClearCacheCommand(
    chatId: number,
    userId: number,
    messageText?: string,
  ): Promise<void> {
    try {
      const hasAdmin = await this.authService.hasPermission(
        userId,
        UserRole.ADMIN,
      );
      if (!hasAdmin) {
        await this.botCoreService.sendMessage(
          chatId,
          getMessage(BotMessages.ERROR_NO_PERMISSION),
        );
        return;
      }

      await this.botCoreService.sendMessage(
        chatId,
        'ℹ️ **Thông tin:**\n\n' +
          'Hệ thống hiện sử dụng ethers.js để lấy balance trực tiếp từ blockchain.\n' +
          'Không còn sử dụng cache nữa, mỗi request sẽ lấy dữ liệu mới nhất từ blockchain.',
      );
    } catch (error) {
      this.logger.error('Error in handleClearCacheCommand:', error);
      await this.botCoreService.sendMessage(
        chatId,
        '❌ Có lỗi xảy ra khi xóa cache!',
      );
    }
  }

  /**
   * Handle /api_status command
   */
  async handleApiStatusCommand(
    chatId: number,
    userId: number,
  ): Promise<void> {
    try {
      const hasAdmin = await this.authService.hasPermission(
        userId,
        UserRole.ADMIN,
      );
      if (!hasAdmin) {
        await this.botCoreService.sendMessage(
          chatId,
          getMessage(BotMessages.ERROR_NO_PERMISSION),
        );
        return;
      }

      await this.botCoreService.sendMessage(
        chatId,
        'ℹ️ **Thông tin:**\n\n' +
          'Hệ thống hiện sử dụng ethers.js để lấy balance trực tiếp từ blockchain qua RPC công khai.\n' +
          'Không còn sử dụng Etherscan API key nữa.',
      );
    } catch (error) {
      this.logger.error('Error in handleApiStatusCommand:', error);
      await this.botCoreService.sendMessage(
        chatId,
        '❌ Có lỗi xảy ra khi lấy trạng thái API!',
      );
    }
  }

  /**
   * Handle /set_credit command - Yêu cầu nhập số credit
   */
  async handleSetCreditCommand(
    chatId: number,
    userId: number,
  ): Promise<void> {
    try {
      const hasAdmin = await this.authService.hasPermission(
        userId,
        UserRole.ADMIN,
      );
      if (!hasAdmin) {
        await this.botCoreService.sendMessage(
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
      await this.botCoreService.sendMessage(
        chatId,
        '📝 *Cập nhật Credit*\n\nVui lòng nhập số USDT cho credit \\(ví dụ: 100\\)\n\nCredit sẽ được cộng vào available\\.',
      );
    } catch (error) {
      this.logger.error('Error in handleSetCreditCommand:', error);
      await this.botCoreService.sendMessage(
        chatId,
        '❌ Có lỗi xảy ra khi cập nhật credit!',
      );
    }
  }

  /**
   * Handle /set_debit command - Yêu cầu nhập số debit
   */
  async handleSetDebitCommand(
    chatId: number,
    userId: number,
  ): Promise<void> {
    try {
      const hasAdmin = await this.authService.hasPermission(
        userId,
        UserRole.ADMIN,
      );
      if (!hasAdmin) {
        await this.botCoreService.sendMessage(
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
      await this.botCoreService.sendMessage(
        chatId,
        '📝 *Cập nhật Debit*\n\nVui lòng nhập số USDT cho debit \\(ví dụ: 50\\)\n\nDebit sẽ được trừ từ available\\.',
      );
    } catch (error) {
      this.logger.error('Error in handleSetDebitCommand:', error);
      await this.botCoreService.sendMessage(
        chatId,
        '❌ Có lỗi xảy ra khi cập nhật debit!',
      );
    }
  }

  /**
   * Handle /reset_credit_debit command - Reset credit và debit về 0
   */
  async handleResetCreditDebitCommand(
    chatId: number,
    userId: number,
  ): Promise<void> {
    try {
      const hasAdmin = await this.authService.hasPermission(
        userId,
        UserRole.ADMIN,
      );
      if (!hasAdmin) {
        await this.botCoreService.sendMessage(
          chatId,
          getMessage(BotMessages.ERROR_NO_PERMISSION),
        );
        return;
      }

      const result =
        await this.alixpayControllerService.resetCreditDebit(userId);

      if (result.success) {
        await this.botCoreService.sendMessage(chatId, `✅ ${result.message}`);
      } else {
        await this.botCoreService.sendMessage(chatId, `❌ ${result.message}`);
      }
    } catch (error) {
      this.logger.error('Error in handleResetCreditDebitCommand:', error);
      await this.botCoreService.sendMessage(
        chatId,
        '❌ Có lỗi xảy ra khi reset credit/debit!',
      );
    }
  }

  /**
   * Handle /deposit command - Yêu cầu nhập username
   */
  async handleDepositCommand(
    chatId: number,
    userId: number,
  ): Promise<void> {
    try {
      const hasAdmin = await this.authService.hasPermission(
        userId,
        UserRole.ADMIN,
      );
      if (!hasAdmin) {
        await this.botCoreService.sendMessage(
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
      await this.botCoreService.sendMessage(
        chatId,
        '💰 *Xem Lịch Sử Giao Dịch*\n\nVui lòng nhập tên username của user cần xem lịch sử giao dịch \\(nạp tiền và rút từ quỹ tương trợ\\)\\.\n\n**Ví dụ:** `kien1`',
      );
    } catch (error) {
      this.logger.error('Error in handleDepositCommand:', error);
      await this.botCoreService.sendMessage(
        chatId,
        '❌ Có lỗi xảy ra khi bắt đầu xem lịch sử nạp tiền!',
      );
    }
  }
}

