import { Injectable, Logger } from '@nestjs/common';
import { BotMessages, getMessage } from '@shared/enums/bot-messages.enum';
import { AlixpayService } from '../services/alixpay.service';
import { MasterFundConfigService } from '../services/master-fund-config.service';
import { AuthService } from '../../auth/auth.service';
import { MessageBuilder } from '@shared/message_builder';
import { DiscordWebhookService } from '@shared/services/discord-webhook.service';

interface AlixpayResponse {
  success: boolean;
  message: string;
  keyboard?: any;
}

@Injectable()
export class AlixpayControllerService {
  private readonly logger = new Logger(AlixpayControllerService.name);

  constructor(
    private alixpayService: AlixpayService,
    private masterFundConfigService: MasterFundConfigService,
    private authService: AuthService,
    private discordWebhook: DiscordWebhookService,
  ) {}

  async handleAlixpayCommand(
    chatId: number,
    userId: number,
    commandText?: string,
  ): Promise<AlixpayResponse> {
    try {
      // Lấy thông tin Master Fund
      const result = await this.alixpayService.getMasterFundInfo();

      if (!result.success || !result.data) {
        await this.discordWebhook.auditWebhook(
          'MasterFund API response error',
          result.message || getMessage(BotMessages.ERROR_GENERAL),
          {
            chatId,
            userId,
            commandText: commandText || '',
            apiResponse: result,
          },
        );
        return {
          success: false,
          message: result.message || getMessage(BotMessages.ERROR_GENERAL),
        };
      }

      // Kiểm tra quyền truy cập
      const isAuthorized = this.alixpayService.isAuthorizedUser(chatId);

      // Lấy thông tin user để xác định role
      const user = await this.authService.findByTelegramId(userId);
      const userRole = user?.role;

      // Chỉ Admin và Dev mới có keyboard với các network
      if (userRole === 'ADMIN' || userRole === 'DEV') {
        // Tạo message hiển thị balance, available, reserved (Admin xem cả tổng số dư, credit, debit)
        const isAdmin = userRole === 'ADMIN' || userRole === 'DEV';

        // Admin: lấy reserved từ DB (lần cuối) thay vì từ API để tránh mất thông tin khi API trả về 0
        const reservedFromDb =
          await this.masterFundConfigService.getReserveAmount();

        const message = this.alixpayService.buildSimpleMasterFundMessage(
          result.data.balance,
          result.data.available,
          reservedFromDb, // Dùng reserved từ DB cho admin
          result.data.credit || 0,
          result.data.debit || 0,
          result.data.currency || 'USDT',
          isAdmin,
        );

        // Tạo keyboard với 6 nút: BEP20, ERC20, SOL, TON, TRC20, Partner Deposit Wallet
        const keyboard = MessageBuilder.buildMasterFundNetworkKeyboard(
          result.data.wallets || [],
          this.alixpayService.getPartnerWalletAddress(),
        );

        this.logger.log('Success: true', message);
        return {
          success: true,
          message,
          keyboard,
        };
      } else {
        // User và Advanced User: hiển thị thông tin đơn giản (không có tổng số dư, credit, debit)
        const message = this.alixpayService.buildSimpleMasterFundMessage(
          result.data.balance,
          result.data.available,
          result.data.reserved,
          result.data.credit || 0,
          result.data.debit || 0,
          result.data.currency || 'USDT',
          false, // Không phải admin
        );

        // Tạo keyboard cho partner wallet
        const partnerWalletAddress =
          this.alixpayService.getPartnerWalletAddress();
        const keyboard =
          MessageBuilder.buildCopyPartnerWalletKeyboard(partnerWalletAddress);

        this.logger.log('Success: true', message);
        return {
          success: true,
          message,
          keyboard,
        };
      }
    } catch (error) {
      this.logger.error('Error in handleAlixpayCommand:', error);
      await this.discordWebhook.auditWebhook(
        'Exception in handleAlixpayCommand',
        'Unexpected exception occurred in MasterFund flow',
        {
          chatId,
          userId,
          commandText: commandText || '',
          error: (error as any)?.message || String(error),
        },
      );
      return {
        success: false,
        message: getMessage(BotMessages.ERROR_GENERAL),
      };
    }
  }

  /**
   * Lấy địa chỉ ví theo network
   */
  async getWalletAddressByNetwork(
    network: string,
  ): Promise<{ success: boolean; address?: string; message?: string }> {
    try {
      // Lấy thông tin Master Fund từ API
      const result = await this.alixpayService.getMasterFundInfo();

      if (!result.success || !result.data) {
        return {
          success: false,
          message: result.message || 'Không thể lấy thông tin Master Fund',
        };
      }

      // Validate wallets array
      if (!result.data.wallets || !Array.isArray(result.data.wallets)) {
        return {
          success: false,
          message: 'Không tìm thấy danh sách ví',
        };
      }

      // Tìm wallet theo network
      const networkUpper = network.toUpperCase();
      const wallet = result.data.wallets.find(
        (w) => w?.network && w.network.toUpperCase() === networkUpper,
      );

      if (!wallet || !wallet.address) {
        return {
          success: false,
          message: `Không tìm thấy ví cho network ${network}`,
        };
      }

      return {
        success: true,
        address: wallet.address,
      };
    } catch (error) {
      this.logger.error('Error in getWalletAddressByNetwork:', error);
      return {
        success: false,
        message: 'Lỗi khi lấy địa chỉ ví',
      };
    }
  }

  /**
   * Lấy partner wallet address
   */
  getPartnerWalletAddress(): string {
    return this.alixpayService.getPartnerWalletAddress();
  }

  /**
   * Lấy reserve amount hiện tại
   */
  async getReserveAmount(): Promise<number> {
    return await this.masterFundConfigService.getReserveAmount();
  }

  /**
   * Cập nhật reserve amount (chỉ Admin)
   */
  async updateReserveAmount(
    amount: number,
    userId: number,
  ): Promise<{ success: boolean; message: string }> {
    try {
      const user = await this.authService.findByTelegramId(userId);
      if (!user || (user.role !== 'ADMIN' && user.role !== 'DEV')) {
        return {
          success: false,
          message: 'Chỉ Admin mới có quyền cập nhật reserve amount',
        };
      }

      if (amount < 0) {
        return {
          success: false,
          message: 'Reserve amount phải >= 0',
        };
      }

      await this.masterFundConfigService.updateReserveAmount(
        amount,
        userId.toString(),
      );

      return {
        success: true,
        message: `Đã cập nhật reserve amount thành ${amount} USDT`,
      };
    } catch (error) {
      this.logger.error('Error updating reserve amount:', error);
      return {
        success: false,
        message: `Lỗi: ${(error as Error).message}`,
      };
    }
  }

  /**
   * Lấy thông tin config hiện tại
   */
  async getConfigInfo(): Promise<{
    success: boolean;
    reserveAmount?: number;
    credit?: number;
    debit?: number;
    message?: string;
  }> {
    try {
      const config = await this.masterFundConfigService.getConfig();
      const { credit, debit } =
        await this.masterFundConfigService.getCreditDebit();
      return {
        success: true,
        reserveAmount: config?.reserveAmount ?? 170,
        credit,
        debit,
      };
    } catch (error) {
      this.logger.error('Error getting config:', error);
      return {
        success: false,
        message: `Lỗi: ${(error as Error).message}`,
      };
    }
  }

  /**
   * Cập nhật credit (cộng vào available)
   */
  async updateCredit(
    userId: number,
    amount: number,
  ): Promise<{ success: boolean; message: string }> {
    try {
      const user = await this.authService.findByTelegramId(userId);
      if (!user || (user.role !== 'ADMIN' && user.role !== 'DEV')) {
        return {
          success: false,
          message: 'Chỉ Admin mới có quyền cập nhật credit',
        };
      }

      if (amount < 0) {
        return {
          success: false,
          message: 'Credit phải >= 0',
        };
      }

      await this.masterFundConfigService.updateCredit(
        amount,
        userId.toString(),
      );

      await this.discordWebhook.auditWebhook(
        'MasterFund credit updated',
        `Credit updated to ${amount} USDT`,
        {
          userId: userId.toString(),
          amount,
        },
      );

      return {
        success: true,
        message: `Đã cập nhật credit thành ${amount} USDT`,
      };
    } catch (error) {
      this.logger.error('Error updating credit:', error);
      return {
        success: false,
        message: `Lỗi: ${(error as Error).message}`,
      };
    }
  }

  /**
   * Cập nhật debit (trừ từ available)
   */
  async updateDebit(
    userId: number,
    amount: number,
  ): Promise<{ success: boolean; message: string }> {
    try {
      const user = await this.authService.findByTelegramId(userId);
      if (!user || (user.role !== 'ADMIN' && user.role !== 'DEV')) {
        return {
          success: false,
          message: 'Chỉ Admin mới có quyền cập nhật debit',
        };
      }

      if (amount < 0) {
        return {
          success: false,
          message: 'Debit phải >= 0',
        };
      }

      await this.masterFundConfigService.updateDebit(amount, userId.toString());

      await this.discordWebhook.auditWebhook(
        'MasterFund debit updated',
        `Debit updated to ${amount} USDT`,
        {
          userId: userId.toString(),
          amount,
        },
      );

      return {
        success: true,
        message: `Đã cập nhật debit thành ${amount} USDT`,
      };
    } catch (error) {
      this.logger.error('Error updating debit:', error);
      return {
        success: false,
        message: `Lỗi: ${(error as Error).message}`,
      };
    }
  }

  /**
   * Reset credit và debit về 0
   */
  async resetCreditDebit(
    userId: number,
  ): Promise<{ success: boolean; message: string }> {
    try {
      const user = await this.authService.findByTelegramId(userId);
      if (!user || (user.role !== 'ADMIN' && user.role !== 'DEV')) {
        return {
          success: false,
          message: 'Chỉ Admin mới có quyền reset credit/debit',
        };
      }

      await this.masterFundConfigService.resetCreditDebit(userId.toString());

      await this.discordWebhook.auditWebhook(
        'MasterFund credit/debit reset',
        'Credit and debit reset to 0',
        {
          userId: userId.toString(),
        },
      );

      return {
        success: true,
        message: 'Đã reset credit và debit về 0',
      };
    } catch (error) {
      this.logger.error('Error resetting credit/debit:', error);
      return {
        success: false,
        message: `Lỗi: ${(error as Error).message}`,
      };
    }
  }
}
