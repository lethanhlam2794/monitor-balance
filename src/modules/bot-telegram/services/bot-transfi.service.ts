// Import các thư viện cần thiết
import { Injectable, Logger, Inject } from '@nestjs/common';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import type { Cache } from 'cache-manager';

// Import services
import { AuthService } from '../../auth/auth.service';
import { TransfiHoldstationControllerService } from '../../transfi-holdstation/controllers/transfi-holdstation.controller';
import { KeyboardBuilder } from '@shared/keyboard-builder';
import { escapeMarkdownV2 } from '@shared/message_builder';
import { getMessage, BotMessages } from '@shared/enums/bot-messages.enum';
import { TRANSFI_SENDERS_WALLET_ADDRESS } from '@shared/constants';
import { UserRole } from '../../auth/enums/user-role.enum';
import { BotCoreService } from './bot-core.service';

// Constants
const CACHE_TIMEOUT = 5 * 60 * 1000; // 5 minutes

/**
 * Service xử lý các thao tác liên quan đến Transfi
 */
@Injectable()
export class BotTransfiService {
  private readonly logger = new Logger(BotTransfiService.name);

  constructor(
    private authService: AuthService,
    private transfiHoldstationControllerService: TransfiHoldstationControllerService,
    @Inject(CACHE_MANAGER) private cacheManager: Cache,
    private botCoreService: BotCoreService,
  ) {}

  /**
   * Xử lý khi user chọn xem số tiền Transfi
   */
  async handleTransfiViewBalance(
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
        await this.transfiHoldstationControllerService.handleViewBalance(
          chatId,
          userId,
        );

      if (result.success) {
        const bot = this.botCoreService.getBot();
        try {
          await bot.sendMessage(chatId, result.message, {
            parse_mode: 'HTML',
            reply_markup: result.keyboard,
          });
        } catch (error) {
          this.logger.warn(
            'Failed to send message with HTML, trying plain text:',
            error,
          );
          const plainText = result.message
            .replace(/<[^>]*>/g, '')
            .replace(/&amp;/g, '&')
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>');
          await this.botCoreService.sendMessage(chatId, plainText);
          if (result.keyboard) {
            await bot.sendMessage(chatId, 'Chọn:', {
              reply_markup: result.keyboard,
            });
          }
        }
      } else {
        await this.botCoreService.sendMessage(chatId, result.message);
      }
    } catch (error) {
      this.logger.error('Error in handleTransfiViewBalance:', error);
      await this.botCoreService.sendMessage(
        chatId,
        getMessage(BotMessages.ERROR_GENERAL),
      );
    }
  }

  /**
   * Xử lý khi user chọn nạp
   */
  async handleTransfiTopup(chatId: number, userId: number): Promise<void> {
    try {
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

      const user = await this.authService.findByTelegramId(userId);
      if (!user) {
        await this.botCoreService.sendMessage(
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
        await this.botCoreService.sendMessageWithKeyboard(
          chatId,
          result.message,
          result.keyboard,
        );
      } else {
        await this.botCoreService.sendMessage(chatId, result.message);
      }
    } catch (error) {
      this.logger.error('Error in handleTransfiTopup:', error);
      await this.botCoreService.sendMessage(
        chatId,
        getMessage(BotMessages.ERROR_GENERAL),
      );
    }
  }

  /**
   * Xử lý khi user chọn symbol
   */
  async handleTransfiSymbolSelection(
    chatId: number,
    userId: number,
    symbol: string,
  ): Promise<void> {
    try {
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

      const user = await this.authService.findByTelegramId(userId);
      if (!user) {
        await this.botCoreService.sendMessage(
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
        await this.botCoreService.sendMessageWithKeyboard(
          chatId,
          result.message,
          result.keyboard,
        );
      } else {
        await this.botCoreService.sendMessage(chatId, result.message);
      }
    } catch (error) {
      this.logger.error('Error in handleTransfiSymbolSelection:', error);
      await this.botCoreService.sendMessage(
        chatId,
        getMessage(BotMessages.ERROR_GENERAL),
      );
    }
  }

  /**
   * Xử lý khi user chọn network
   */
  async handleTransfiNetworkSelection(
    chatId: number,
    userId: number,
    symbol: string,
    network: string,
  ): Promise<void> {
    try {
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

      const user = await this.authService.findByTelegramId(userId);
      if (!user) {
        await this.botCoreService.sendMessage(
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
        if (result.walletAddress && result.cryptoTicker) {
          await this.cacheManager.set(
            `transfi_wallet_info:${userId}`,
            {
              walletAddress: result.walletAddress,
              cryptoTicker: result.cryptoTicker,
            },
            10 * 60 * 1000,
          );
        }

        await this.botCoreService.sendMessageWithKeyboard(
          chatId,
          result.message,
          result.keyboard,
        );
      } else {
        await this.botCoreService.sendMessage(chatId, result.message);
      }
    } catch (error) {
      this.logger.error('Error in handleTransfiNetworkSelection:', error);
      await this.botCoreService.sendMessage(
        chatId,
        getMessage(BotMessages.ERROR_GENERAL),
      );
    }
  }

  /**
   * Xử lý khi user chọn số tiền
   */
  async handleTransfiAmountSelection(
    chatId: number,
    userId: number,
    cryptoTicker: string,
    amount: number,
  ): Promise<void> {
    try {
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
        await this.botCoreService.sendMessageWithKeyboard(
          chatId,
          result.message,
          result.keyboard,
        );
      } else {
        await this.botCoreService.sendMessage(chatId, result.message);
      }
    } catch (error) {
      this.logger.error('Error in handleTransfiAmountSelection:', error);
      await this.botCoreService.sendMessage(
        chatId,
        getMessage(BotMessages.ERROR_GENERAL),
      );
    }
  }

  /**
   * Xử lý khi user chọn "Số khác"
   */
  async handleTransfiCustomAmount(
    chatId: number,
    userId: number,
    cryptoTicker: string,
  ): Promise<void> {
    try {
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

      const walletInfo = await this.cacheManager.get<{
        walletAddress: string;
        cryptoTicker: string;
      }>(`transfi_wallet_info:${userId}`);

      const walletAddress =
        walletInfo?.walletAddress || 'Không tìm thấy địa chỉ ví';

      await this.cacheManager.set(
        `transfi_custom_amount:${userId}`,
        { cryptoTicker },
        10 * 60 * 1000,
      );

      const keyboard = KeyboardBuilder.buildCopyMultipleWalletsKeyboard(
        walletAddress,
        '📋 Sao chép địa chỉ ví',
        1,
        false,
      );

      await this.botCoreService.sendMessageWithKeyboard(
        chatId,
        `💵 *${escapeMarkdownV2('Nạp tiền')} \\- ${escapeMarkdownV2(cryptoTicker)}*\n\n` +
          `🔴 ${escapeMarkdownV2('Địa chỉ ví cần nạp')}:\n\`${escapeMarkdownV2(walletAddress)}\`\n\n` +
          `${escapeMarkdownV2('Vui lòng nhập số tiền bạn muốn nạp (chỉ nhập số, ví dụ: 3000)')}:`,
        keyboard,
      );
    } catch (error) {
      this.logger.error('Error in handleTransfiCustomAmount:', error);
      await this.botCoreService.sendMessage(
        chatId,
        getMessage(BotMessages.ERROR_GENERAL),
      );
    }
  }

  /**
   * Xử lý khi user nhập số tiền custom
   */
  async handleTransfiCustomAmountInput(
    chatId: number,
    userId: number,
    input: string,
    cryptoTicker: string,
  ): Promise<void> {
    try {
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

      await this.cacheManager.del(`transfi_custom_amount:${userId}`);

      const amount = parseFloat(input.trim());

      if (isNaN(amount) || amount <= 0) {
        const walletInfo = await this.cacheManager.get<{
          walletAddress: string;
          cryptoTicker: string;
        }>(`transfi_wallet_info:${userId}`);

        const walletAddress =
          walletInfo?.walletAddress || 'Không tìm thấy địa chỉ ví';

        const keyboard = KeyboardBuilder.buildCopyMultipleWalletsKeyboard(
          walletAddress,
          '📋 Sao chép địa chỉ ví',
          1,
          false,
        );

        await this.botCoreService.sendMessageWithKeyboard(
          chatId,
          `💵 *${escapeMarkdownV2('Nạp tiền')} \\- ${escapeMarkdownV2(cryptoTicker)}*\n\n` +
            `🔴 ${escapeMarkdownV2('Địa chỉ ví cần nạp')}:\n\`${escapeMarkdownV2(walletAddress)}\`\n\n` +
            `❌ ${escapeMarkdownV2('Số tiền không hợp lệ. Vui lòng nhập số tiền lớn hơn 0.')}\n\n` +
            `${escapeMarkdownV2('Ví dụ')}: ${escapeMarkdownV2('3000')}`,
          keyboard,
        );
        await this.cacheManager.set(
          `transfi_custom_amount:${userId}`,
          { cryptoTicker },
          10 * 60 * 1000,
        );
        return;
      }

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
        await this.botCoreService.sendMessageWithKeyboard(
          chatId,
          result.message,
          result.keyboard,
        );
      } else {
        await this.botCoreService.sendMessage(chatId, result.message);
      }
    } catch (error) {
      this.logger.error('Error in handleTransfiCustomAmountInput:', error);
      await this.cacheManager.del(`transfi_custom_amount:${userId}`);
      await this.botCoreService.sendMessage(
        chatId,
        getMessage(BotMessages.ERROR_GENERAL),
      );
    }
  }

  /**
   * Xử lý khi user nhập sendersWalletAddress
   */
  async handleTransfiWalletInput(
    chatId: number,
    userId: number,
    input: string,
    cryptoTicker: string,
    amount: number,
  ): Promise<void> {
    try {
      await this.cacheManager.del(`transfi_wallet:${userId}`);

      const sendersWalletAddress = input.trim();

      const isValidAddress =
        sendersWalletAddress &&
        ((sendersWalletAddress.startsWith('0x') &&
          sendersWalletAddress.length === 42) ||
          (sendersWalletAddress.length >= 26 &&
            sendersWalletAddress.length <= 50));

      const walletInfo = await this.cacheManager.get<{
        walletAddress: string;
        cryptoTicker: string;
      }>(`transfi_wallet_info:${userId}`);

      const walletAddress =
        walletInfo?.walletAddress || 'Không tìm thấy địa chỉ ví';

      if (!isValidAddress) {
        const keyboard = KeyboardBuilder.buildCopyMultipleWalletsKeyboard(
          walletAddress,
          '📋 Sao chép địa chỉ ví',
          1,
          false,
        );

        await this.botCoreService.sendMessageWithKeyboard(
          chatId,
          `💵 *${escapeMarkdownV2('Nạp tiền')} \\- ${escapeMarkdownV2(cryptoTicker)}*\n\n` +
            `🔴 ${escapeMarkdownV2('Địa chỉ ví cần nạp')}:\n\`${escapeMarkdownV2(walletAddress)}\`\n\n` +
            `${escapeMarkdownV2('Số tiền')}: ${escapeMarkdownV2(String(amount))} ${escapeMarkdownV2('USDT')}\n\n` +
            `❌ ${escapeMarkdownV2('Địa chỉ ví của bạn không hợp lệ. Vui lòng nhập lại.')}\n\n` +
            `${escapeMarkdownV2('Địa chỉ ví phải có độ dài hợp lệ (26-50 ký tự hoặc 0x + 40 ký tự hex).')}`,
          keyboard,
        );
        await this.cacheManager.set(
          `transfi_wallet:${userId}`,
          { cryptoTicker, amount },
          10 * 60 * 1000,
        );
        return;
      }

      const result =
        await this.transfiHoldstationControllerService.handleCreatePrefund(
          chatId,
          userId,
          cryptoTicker,
          amount,
          sendersWalletAddress,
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
      this.logger.error('Error in handleTransfiWalletInput:', error);
      await this.cacheManager.del(`transfi_wallet:${userId}`);
      await this.botCoreService.sendMessage(
        chatId,
        getMessage(BotMessages.ERROR_GENERAL),
      );
    }
  }

  /**
   * Xử lý command /transfi_create_prefund
   */
  async handleTransfiCreatePrefundCommand(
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

      const parts = commandText?.split(' ').filter((p) => p) || [];
      if (parts.length < 3) {
        await this.botCoreService.sendMessage(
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
        await this.botCoreService.sendMessage(
          chatId,
          '❌ Số tiền không hợp lệ. Vui lòng nhập số tiền lớn hơn 0.',
        );
        return;
      }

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
        await this.botCoreService.sendMessageWithKeyboard(
          chatId,
          result.message,
          result.keyboard,
        );
      } else {
        await this.botCoreService.sendMessage(chatId, result.message);
      }
    } catch (error) {
      this.logger.error('Error in handleTransfiCreatePrefundCommand:', error);
      await this.botCoreService.sendMessage(
        chatId,
        getMessage(BotMessages.ERROR_GENERAL),
      );
    }
  }
}
