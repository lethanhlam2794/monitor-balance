import { Injectable, Logger } from '@nestjs/common';
import { BotMessages, getMessage } from '@shared/enums/bot-messages.enum';
import {
  TransfiHoldstationService,
  TransfiToken,
} from '../services/transfi-holdstation.service';
import { DiscordWebhookService } from '@shared/services/discord-webhook.service';
import { AuthService } from '../../auth/auth.service';
import { UserRole } from '../../auth/enums/user-role.enum';
import { escapeMarkdownV2 } from '@shared/message_builder';

interface TransfiResponse {
  success: boolean;
  message: string;
  keyboard?: any;
  walletAddress?: string; // Địa chỉ ví cần nạp
  cryptoTicker?: string; // CryptoTicker
}

@Injectable()
export class TransfiHoldstationControllerService {
  private readonly logger = new Logger(
    TransfiHoldstationControllerService.name,
  );

  constructor(
    private transfiService: TransfiHoldstationService,
    private discordWebhook: DiscordWebhookService,
    private authService: AuthService,
  ) {}

  /**
   * Xử lý command chính - hiển thị keyboard chọn chức năng
   */
  async handleTransfiHoldstationCommand(
    chatId: number,
    userId: number,
  ): Promise<TransfiResponse> {
    try {
      // Lấy user role để kiểm tra quyền
      const user = await this.authService.findByTelegramId(userId);
      const userRole = user?.role;
      const isAdmin = userRole === UserRole.ADMIN || userRole === UserRole.DEV;

      const keyboard = this.createFunctionSelectionKeyboard(isAdmin);
      const message =
        '💰 *Quỹ đối ứng nội địa*\n\nChọn chức năng bạn muốn sử dụng:';

      return {
        success: true,
        message,
        keyboard,
      };
    } catch (error) {
      this.logger.error('Error in handleTransfiHoldstationCommand:', error);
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

      const message = await this.transfiService.buildBalanceMessage(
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
  private createFunctionSelectionKeyboard(isAdmin: boolean = false): any {
    const keyboard: any[] = [
      [
        {
          text: '💰 Xem số tiền',
          callback_data: 'transfi_view_balance',
        },
      ],
    ];

    // Chỉ admin mới thấy nút "Nạp"
    if (isAdmin) {
      keyboard.push([
        {
          text: '💵 Nạp',
          callback_data: 'transfi_topup',
        },
      ]);
    }

    return {
      inline_keyboard: keyboard,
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

  /**
   * Xử lý khi user chọn nạp - hiển thị danh sách symbol
   */
  async handleTopup(chatId: number, userId: number): Promise<TransfiResponse> {
    try {
      const result = await this.transfiService.listTokens();

      if (!result.success || !result.data || result.data.length === 0) {
        await this.discordWebhook.auditWebhook(
          'Transfi list tokens error',
          result.message || 'Không tìm thấy token nào',
          {
            chatId,
            userId,
            apiResponse: result,
          },
        );
        return {
          success: false,
          message: result.message || 'Không tìm thấy token nào để nạp',
        };
      }

      // Lọc chỉ lấy USDC và USDT
      const allowedSymbols = ['USDC', 'USDT'];
      const filteredTokens = result.data.filter((token) =>
        allowedSymbols.includes(token.symbol),
      );

      if (filteredTokens.length === 0) {
        return {
          success: false,
          message: 'Không tìm thấy token USDC hoặc USDT',
        };
      }

      // Group tokens theo symbol
      const symbolMap = new Map<string, TransfiToken[]>();
      filteredTokens.forEach((token) => {
        const symbol = token.symbol;
        if (!symbolMap.has(symbol)) {
          symbolMap.set(symbol, []);
        }
        symbolMap.get(symbol)!.push(token);
      });

      // Tạo keyboard chọn symbol
      const keyboard = this.createSymbolSelectionKeyboard(
        Array.from(symbolMap.keys()),
      );

      return {
        success: true,
        message: `💵 *${escapeMarkdownV2('Nạp tiền')}*\n\n${escapeMarkdownV2('Chọn đồng tiền bạn muốn nạp')}:`,
        keyboard,
      };
    } catch (error) {
      this.logger.error('Error in handleTopup:', error);
      await this.discordWebhook.auditWebhook(
        'Exception in handleTopup',
        'Unexpected exception occurred in Topup flow',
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
   * Xử lý khi user chọn symbol - hiển thị danh sách network
   */
  async handleSymbolSelection(
    chatId: number,
    userId: number,
    symbol: string,
  ): Promise<TransfiResponse> {
    try {
      const result = await this.transfiService.listTokens();

      if (!result.success || !result.data || result.data.length === 0) {
        return {
          success: false,
          message: 'Không tìm thấy token nào',
        };
      }

      // Lọc tokens theo symbol
      const tokens = result.data.filter((token) => token.symbol === symbol);

      if (tokens.length === 0) {
        return {
          success: false,
          message: `${escapeMarkdownV2('Không tìm thấy mạng lưới nào cho đồng tiền')} ${escapeMarkdownV2(symbol)}`,
        };
      }

      // Tạo keyboard chọn network
      const keyboard = this.createNetworkSelectionKeyboard(symbol, tokens);

      return {
        success: true,
        message: `💵 *${escapeMarkdownV2('Nạp tiền')} \\- ${escapeMarkdownV2(symbol)}*\n\n${escapeMarkdownV2('Chọn mạng lưới')}:`,
        keyboard,
      };
    } catch (error) {
      this.logger.error('Error in handleSymbolSelection:', error);
      await this.discordWebhook.auditWebhook(
        'Exception in handleSymbolSelection',
        'Unexpected exception occurred in Symbol selection flow',
        {
          chatId,
          userId,
          symbol,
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
   * Xử lý khi user chọn network - hiển thị địa chỉ ví và hướng dẫn
   */
  async handleNetworkSelection(
    chatId: number,
    userId: number,
    symbol: string,
    network: string,
  ): Promise<TransfiResponse> {
    try {
      // Lấy danh sách tokens để tìm cryptoTicker
      const result = await this.transfiService.listTokens();

      if (!result.success || !result.data || result.data.length === 0) {
        return {
          success: false,
          message: 'Không tìm thấy token nào',
        };
      }

      // Tìm token theo symbol và network
      const token = result.data.find(
        (t) => t.symbol === symbol && t.network === network,
      );

      if (!token) {
        return {
          success: false,
          message: `${escapeMarkdownV2('Không tìm thấy token cho')} ${escapeMarkdownV2(symbol)} ${escapeMarkdownV2('trên mạng lưới')} ${escapeMarkdownV2(network)}`,
        };
      }

      const cryptoTicker = token.cryptoTicker;

      // Lấy địa chỉ ví cần nạp
      const walletResult =
        await this.transfiService.getCryptoPrefundWallet(cryptoTicker);

      if (!walletResult.success || !walletResult.data) {
        await this.discordWebhook.auditWebhook(
          'Transfi get wallet error',
          walletResult.message || 'Không lấy được địa chỉ ví',
          {
            chatId,
            userId,
            cryptoTicker,
            apiResponse: walletResult,
          },
        );
        return {
          success: false,
          message:
            walletResult.message ||
            'Không lấy được địa chỉ ví. Vui lòng thử lại.',
        };
      }

      const walletAddress = walletResult.data.walletAddress;

      // Lưu walletAddress vào response để bot service có thể lưu vào cache
      return {
        success: true,
        message:
          `💵 *${escapeMarkdownV2('Nạp tiền')} \\- ${escapeMarkdownV2(cryptoTicker)}*\n\n` +
          `🔴 ${escapeMarkdownV2('Địa chỉ ví cần nạp')}:\n\`${escapeMarkdownV2(walletAddress)}\``,
        keyboard: this.createAmountSelectionKeyboard(
          cryptoTicker,
          walletAddress,
        ),
        walletAddress, // Thêm walletAddress vào response
        cryptoTicker, // Thêm cryptoTicker vào response
      };
    } catch (error) {
      this.logger.error('Error in handleNetworkSelection:', error);
      await this.discordWebhook.auditWebhook(
        'Exception in handleNetworkSelection',
        'Unexpected exception occurred in Network selection flow',
        {
          chatId,
          userId,
          symbol,
          network,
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
   * Xử lý tạo prefund
   */
  async handleCreatePrefund(
    chatId: number,
    userId: number,
    cryptoTicker: string,
    amount: number,
    sendersWalletAddress: string,
  ): Promise<TransfiResponse> {
    try {
      // Tạo partnerId unique
      const partnerId = `gsw_topup_prefund_${Date.now()}`;

      const result = await this.transfiService.createCryptoPrefund(
        cryptoTicker,
        amount,
        sendersWalletAddress,
        partnerId,
        'USDT',
      );

      if (!result.success) {
        await this.discordWebhook.auditWebhook(
          'Transfi create prefund error',
          result.message || 'Không tạo được prefund',
          {
            chatId,
            userId,
            cryptoTicker,
            amount,
            sendersWalletAddress,
            partnerId,
            apiResponse: result,
          },
        );
        return {
          success: false,
          message:
            result.message || 'Không tạo được prefund. Vui lòng thử lại.',
        };
      }

      const message =
        `✅ *${escapeMarkdownV2('Tạo prefund thành công')}*\n\n` +
        `${escapeMarkdownV2('Token')}: ${escapeMarkdownV2(cryptoTicker)}\n` +
        `${escapeMarkdownV2('Số tiền')}: ${escapeMarkdownV2(String(amount))} ${escapeMarkdownV2('USDT')}\n` +
        `${escapeMarkdownV2('Địa chỉ ví của bạn')}: ${escapeMarkdownV2(sendersWalletAddress)}\n` +
        `${escapeMarkdownV2('Partner ID')}: ${escapeMarkdownV2(partnerId)}`;

      const keyboard = this.createBackKeyboard();

      return {
        success: true,
        message,
        keyboard,
      };
    } catch (error) {
      this.logger.error('Error in handleCreatePrefund:', error);
      await this.discordWebhook.auditWebhook(
        'Exception in handleCreatePrefund',
        'Unexpected exception occurred in Create prefund flow',
        {
          chatId,
          userId,
          cryptoTicker,
          amount,
          sendersWalletAddress,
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
   * Tạo keyboard chọn symbol
   */
  private createSymbolSelectionKeyboard(symbols: string[]): any {
    const buttons = symbols.map((symbol) => ({
      text: symbol,
      callback_data: `transfi_symbol_${symbol}`,
    }));

    // Chia thành rows, mỗi row 2 buttons
    const rows: any[] = [];
    for (let i = 0; i < buttons.length; i += 2) {
      rows.push(buttons.slice(i, i + 2));
    }

    // Thêm nút quay lại
    rows.push([
      {
        text: '◀️ Quay lại',
        callback_data: 'transfi_back_to_menu',
      },
    ]);

    return {
      inline_keyboard: rows,
    };
  }

  /**
   * Tạo keyboard chọn network cho symbol
   */
  private createNetworkSelectionKeyboard(
    symbol: string,
    tokens: TransfiToken[],
  ): any {
    const buttons = tokens.map((token) => ({
      text: token.network,
      callback_data: `transfi_network_${symbol}_${token.network}`,
    }));

    // Chia thành rows, mỗi row 2 buttons
    const rows: any[] = [];
    for (let i = 0; i < buttons.length; i += 2) {
      rows.push(buttons.slice(i, i + 2));
    }

    // Thêm nút quay lại
    rows.push([
      {
        text: '◀️ Quay lại',
        callback_data: 'transfi_topup',
      },
    ]);

    return {
      inline_keyboard: rows,
    };
  }

  /**
   * Tạo keyboard chọn số tiền với nút copy địa chỉ ví
   */
  private createAmountSelectionKeyboard(
    cryptoTicker: string,
    walletAddress: string,
  ): any {
    return {
      inline_keyboard: [
        [
          {
            text: '📋 Sao chép địa chỉ ví',
            copy_text: { text: walletAddress },
          } as any,
        ],
        [
          {
            text: '1000 USDT',
            callback_data: `transfi_amount_${cryptoTicker}_1000`,
          },
          {
            text: '2000 USDT',
            callback_data: `transfi_amount_${cryptoTicker}_2000`,
          },
        ],
        [
          {
            text: '5000 USDT',
            callback_data: `transfi_amount_${cryptoTicker}_5000`,
          },
          {
            text: 'Số khác',
            callback_data: `transfi_amount_custom_${cryptoTicker}`,
          },
        ],
        [
          {
            text: '◀️ Quay lại',
            callback_data: 'transfi_topup',
          },
        ],
      ],
    };
  }
}
