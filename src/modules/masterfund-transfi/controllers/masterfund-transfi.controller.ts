import { Injectable, Logger } from '@nestjs/common';
import { BotMessages, getMessage } from '@shared/enums/bot-messages.enum';
import { MasterFundTransfiService } from '../services/masterfund-transfi.service';
import { DiscordWebhookService } from '@shared/services/discord-webhook.service';
import { AuthService } from '../../auth/auth.service';

interface TransfiResponse {
  success: boolean;
  message: string;
  keyboard?: any;
}

@Injectable()
export class MasterFundTransfiControllerService {
  private readonly logger = new Logger(MasterFundTransfiControllerService.name);

  constructor(
    private transfiService: MasterFundTransfiService,
    private discordWebhook: DiscordWebhookService,
    private authService: AuthService,
  ) {}

  /**
   * Xử lý command chính - hiển thị keyboard chọn chức năng
   */
  async handleMasterFundTransfiCommand(
    chatId: number,
    userId: number,
  ): Promise<TransfiResponse> {
    try {
      const keyboard = this.createFunctionSelectionKeyboard();
      const message =
        '💰 *Master Fund Transfi*\n\nChọn chức năng bạn muốn sử dụng:';

      return {
        success: true,
        message,
        keyboard,
      };
    } catch (error) {
      this.logger.error('Error in handleMasterFundTransfiCommand:', error);
      return {
        success: false,
        message: getMessage(BotMessages.ERROR_GENERAL),
      };
    }
  }

  /**
   * Xử lý khi user chọn xem số tiền
   */
  async handleViewBalance(
    chatId: number,
    userId: number,
  ): Promise<TransfiResponse> {
    try {
      const result = await this.transfiService.getBalance();

      if (!result.success || !result.data) {
        await this.discordWebhook.auditWebhook(
          'Transfi API response error',
          result.message || getMessage(BotMessages.ERROR_GENERAL),
          {
            chatId,
            userId,
            apiResponse: result,
          },
        );
        return {
          success: false,
          message: result.message || getMessage(BotMessages.ERROR_GENERAL),
        };
      }

      // Lấy user role để hiển thị khác nhau
      const user = await this.authService.findByTelegramId(userId);
      const userRole = user?.role;

      const message = this.transfiService.buildBalanceMessage(
        result.data.balance,
        result.data.date,
        userRole,
      );

      // Keyboard quay lại menu chính
      const keyboard = this.createBackKeyboard();

      this.logger.log('Success: true', message);
      return {
        success: true,
        message,
        keyboard,
      };
    } catch (error) {
      this.logger.error('Error in handleViewBalance:', error);
      await this.discordWebhook.auditWebhook(
        'Exception in handleViewBalance',
        'Unexpected exception occurred in Transfi flow',
        {
          chatId,
          userId,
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
   * Tạo keyboard chọn chức năng
   */
  private createFunctionSelectionKeyboard(): any {
    return {
      inline_keyboard: [
        [
          {
            text: '💰 Xem số tiền',
            callback_data: 'transfi_view_balance',
          },
        ],
        // Có thể thêm các chức năng khác sau
        // [
        //   {
        //     text: '📊 Chức năng khác',
        //     callback_data: 'transfi_other_function',
        //   },
        // ],
      ],
    };
  }

  /**
   * Tạo keyboard quay lại menu chính
   */
  private createBackKeyboard(): any {
    return {
      inline_keyboard: [
        [
          {
            text: '◀️ Quay lại',
            callback_data: 'transfi_back_to_menu',
          },
        ],
      ],
    };
  }
}
