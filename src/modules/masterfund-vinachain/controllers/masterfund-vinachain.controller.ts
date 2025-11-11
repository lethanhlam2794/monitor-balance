import { Injectable, Logger } from '@nestjs/common';
import { BotMessages, getMessage } from '@shared/enums/bot-messages.enum';
import { MasterFundVinachainService } from '../services/masterfund-vinachain.service';
import { AuthService } from '../../auth/auth.service';
import { MessageBuilder } from '@shared/message_builder';
import { DiscordWebhookService } from '@shared/services/discord-webhook.service';

interface MasterFundVinachainResponse {
  success: boolean;
  message: string;
  keyboard?: any;
}

@Injectable()
export class MasterFundVinachainControllerService {
  private readonly logger = new Logger(
    MasterFundVinachainControllerService.name,
  );

  constructor(
    private masterFundVinachainService: MasterFundVinachainService,
    private authService: AuthService,
    private discordWebhook: DiscordWebhookService,
  ) {}

  async handleMasterFundVinachainCommand(
    chatId: number,
    userId: number,
    commandText?: string,
  ): Promise<MasterFundVinachainResponse> {
    try {
      // Lấy thông tin Master Fund
      const result = await this.masterFundVinachainService.getMasterFundInfo();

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
      const isAuthorized =
        this.masterFundVinachainService.isAuthorizedUser(chatId);

      // Lấy thông tin user để xác định role
      const user = await this.authService.findByTelegramId(userId);
      const userRole = user?.role;

      // Chỉ Admin và Dev mới có keyboard với các network
      if (userRole === 'ADMIN' || userRole === 'DEV') {
        // Tạo message đơn giản chỉ hiển thị balance và currency
        const message =
          this.masterFundVinachainService.buildSimpleMasterFundMessage(
            result.data.balance,
            result.data.currency,
          );

        // Tạo keyboard với 6 nút: BEP20, ERC20, SOL, TON, TRC20, Partner Deposit Wallet
        const keyboard = MessageBuilder.buildMasterFundNetworkKeyboard(
          result.data.wallets,
          this.masterFundVinachainService.getPartnerWalletAddress(),
        );

        this.logger.log('Success: true', message);
        return {
          success: true,
          message,
          keyboard,
        };
      } else {
        // User và Advanced User: giữ nguyên cách cũ
        const message = this.masterFundVinachainService.buildMasterFundMessage(
          result.data.balance,
          result.data.currency,
          result.data.wallets,
          isAuthorized,
          userRole,
        );

        // Tạo keyboard cho partner wallet
        const partnerWalletAddress =
          this.masterFundVinachainService.getPartnerWalletAddress();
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
      this.logger.error('Error in handleMasterFundVinachainCommand:', error);
      await this.discordWebhook.auditWebhook(
        'Exception in handleMasterFundVinachainCommand',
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
      const result = await this.masterFundVinachainService.getMasterFundInfo();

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
    return this.masterFundVinachainService.getPartnerWalletAddress();
  }
}
