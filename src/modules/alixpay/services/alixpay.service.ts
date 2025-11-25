import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { escapeMarkdownV2 } from '@shared/message_builder';
import { DiscordWebhookService } from '@shared/services/discord-webhook.service';

export interface MasterFundResponse {
  success: boolean;
  message: string;
  data?: {
    balance: number;
    currency: string;
    wallets: Array<{
      network: string;
      address: string;
    }>;
  };
}

@Injectable()
export class AlixpayService {
  private readonly logger = new Logger(AlixpayService.name);
  private readonly apiUrl: string;
  private readonly token: string;

  constructor(
    private configService: ConfigService,
    private discordWebhook: DiscordWebhookService,
  ) {
    this.apiUrl =
      this.configService.get<string>('URL_MASTERFUND_VINACHAIN') || '';
    this.token =
      this.configService.get<string>('TOKEN_MASTERFUND_VINACHAIN') || '';
  }

  /**
   * Lấy thông tin Master Fund từ Vinachain API
   */
  async getMasterFundInfo(): Promise<MasterFundResponse> {
    try {
      if (!this.apiUrl) {
        const errorMsg = 'API URL is not configured';
        await this.discordWebhook.auditWebhook(
          'MasterFund config error',
          errorMsg,
          { apiUrl: this.apiUrl, token: this.token ? 'configured' : 'missing' },
        );
        throw new Error(errorMsg);
      }

      const response = await fetch(this.apiUrl, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${this.token}`,
          'Content-Type': 'application/json',
        },
      });

      // Parse response body trước để kiểm tra lỗi đặc biệt
      const data = await response.json();

      // Xử lý trường hợp hết tiền (422 - unprocessable_entity)
      if (
        !response.ok &&
        response.status === 422 &&
        data.code === 'unprocessable_entity' &&
        data.httpCode === 422
      ) {
        this.logger.log('Master fund has no balance - returning balance 0');
        await this.discordWebhook.auditWebhook(
          'MasterFund no balance',
          data.message || 'Master fund does not have enough balance',
          {
            apiUrl: this.apiUrl,
            status: response.status,
            apiResponse: data,
          },
        );

        // Trả về balance = 0 khi hết tiền
        return {
          success: true,
          message: 'Thành công',
          data: {
            balance: 0,
            currency: 'USDT',
            wallets: [],
          },
        };
      }

      if (!response.ok) {
        const errorMsg = `HTTP error! status: ${response.status}`;
        this.logger.error(errorMsg);

        // Bắn audit với chi tiết HTTP error
        this.logger.log('Sending audit webhook for MasterFund HTTP error...');
        await this.discordWebhook.auditWebhook(
          'MasterFund HTTP error',
          errorMsg,
          {
            apiUrl: this.apiUrl,
            status: response.status,
            statusText: response.statusText,
            token: this.token ? 'configured' : 'missing',
            apiResponse: data,
          },
        );
        this.logger.log('Audit webhook sent for MasterFund HTTP error');

        throw new Error(errorMsg);
      }

      // Xử lý trường hợp hết tiền khi response.ok = true nhưng success = false
      if (
        data.success === false &&
        data.code === 'unprocessable_entity' &&
        data.httpCode === 422
      ) {
        this.logger.log('Master fund has no balance - returning balance 0');
        await this.discordWebhook.auditWebhook(
          'MasterFund no balance',
          data.message || 'Master fund does not have enough balance',
          {
            apiUrl: this.apiUrl,
            status: response.status,
            apiResponse: data,
          },
        );

        // Trả về balance = 0 khi hết tiền
        return {
          success: true,
          message: 'Thành công',
          data: {
            balance: 0,
            currency: 'USDT',
            wallets: [],
          },
        };
      }

      // Bắn audit cho tất cả response từ Vinachain API
      const isSuccess = data.success === true;
      this.logger.log(
        `Sending audit webhook for MasterFund API ${isSuccess ? 'success' : 'error'}...`,
      );
      await this.discordWebhook.auditWebhook(
        isSuccess ? 'MasterFund API success' : 'MasterFund API error',
        isSuccess
          ? 'Vinachain API call successful'
          : `API returned error: ${data.message || 'Unknown error'}`,
        {
          apiUrl: this.apiUrl,
          token: this.token ? 'configured' : 'missing',
          apiResponse: data,
          isSuccess,
        },
      );
      this.logger.log(
        `Audit webhook sent for MasterFund API ${isSuccess ? 'success' : 'error'}`,
      );

      if (!isSuccess) {
        this.logger.error('API returned error');
        throw new Error('API returned error');
      }

      const fundInfo = data.data;
      const balance = fundInfo?.balance ?? 0;
      const currency = fundInfo?.currency || 'USDT';
      const wallets = Array.isArray(fundInfo?.walletAddress)
        ? fundInfo.walletAddress
        : [];

      return {
        success: true,
        message: 'Thành công',
        data: {
          balance,
          currency,
          wallets,
        },
      };
    } catch (error) {
      this.logger.error('Error fetching Master Fund info:', error);

      // Bắn audit cho exception
      this.logger.log('Sending audit webhook for MasterFund exception...');
      await this.discordWebhook.auditWebhook(
        'MasterFund exception',
        'Unexpected exception in getMasterFundInfo',
        {
          apiUrl: this.apiUrl,
          token: this.token ? 'configured' : 'missing',
          error: (error as any)?.message || String(error),
        },
      );
      this.logger.log('Audit webhook sent for MasterFund exception');

      return {
        success: false,
        message: `Error: ${error.message}`,
      };
    }
  }

  /**
   * Tạo message đơn giản chỉ hiển thị balance và currency (cho Admin)
   */
  buildSimpleMasterFundMessage(balance: number, currency: string): string {
    const header = escapeMarkdownV2('Số dư quỹ đối ứng quốc tế');
    const currencyLabel = escapeMarkdownV2('Đồng tiền:');
    const balanceLabel = escapeMarkdownV2('Số dư:');
    const lastUpdate = escapeMarkdownV2('Cập nhật lần cuối:');

    // Validate và format các giá trị
    const safeCurrency = currency || 'USDT';
    const safeBalance = (balance ?? 0) - 170;
    const formattedBalance = safeBalance.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });

    return (
      `${header}\n\n` +
      `*${currencyLabel}* ${escapeMarkdownV2(safeCurrency)}\n` +
      `*${balanceLabel}* ${escapeMarkdownV2(formattedBalance)} ${escapeMarkdownV2(safeCurrency)}\n\n` +
      `_${lastUpdate} ${escapeMarkdownV2(new Date().toLocaleString('vi-VN'))}_`
    );
  }

  /**
   * Tạo message hiển thị thông tin Master Fund
   */
  buildMasterFundMessage(
    balance: number,
    currency: string,
    wallets: Array<{ network: string; address: string }>,
    isAuthorized: boolean = false,
    userRole?: string,
  ): string {
    const header = escapeMarkdownV2('Số dư quỹ đối ứng quốc tế');
    const currencyLabel = escapeMarkdownV2('Đồng tiền:');
    const balanceLabel = escapeMarkdownV2('Số dư:');
    const walletLabel = escapeMarkdownV2('Địa chỉ ví:');
    const partnerWalletLabel = escapeMarkdownV2(
      'Địa chỉ ví quỹ đối ứng quốc tế:',
    );
    const lastUpdate = escapeMarkdownV2('Cập nhật lần cuối:');

    // Validate và format các giá trị
    const safeCurrency = currency || 'USDT';
    const safeBalance = balance ?? 0;
    const formattedBalance = safeBalance.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });

    let resultText =
      `${header}\n\n` +
      `*${currencyLabel}* ${escapeMarkdownV2(safeCurrency)}\n` +
      `*${balanceLabel}* ${escapeMarkdownV2(formattedBalance)} ${escapeMarkdownV2(safeCurrency)}\n\n`;

    // Hiển thị wallet addresses dựa trên role
    if (userRole === 'ADMIN' || userRole === 'DEV') {
      // Admin và Dev: hiển thị tất cả wallets + partner wallet
      const walletList = (wallets || [])
        .filter((wallet) => wallet?.network && wallet?.address)
        .map((wallet, index) => {
          return `${index + 1}\\. ${escapeMarkdownV2(wallet.network)}: 🔴 \`${escapeMarkdownV2(wallet.address)}\``;
        })
        .join('\n');
      resultText += `*${walletLabel}*\n${walletList}\n\n`;

      // Thêm partner wallet
      const partnerWallet = this.getPartnerWalletAddress();
      if (partnerWallet) {
        resultText += `*${escapeMarkdownV2('Partner Deposit Wallet')}* 🔴 \`${escapeMarkdownV2(partnerWallet)}\`\n\n`;
      }
    } else {
      // User và Advanced User: chỉ hiển thị partner wallet
      const partnerWallet = this.getPartnerWalletAddress();
      if (partnerWallet) {
        resultText += `*${partnerWalletLabel}* 🔴 \`${escapeMarkdownV2(partnerWallet)}\`\n\n`;
      }
    }

    resultText += `_${lastUpdate} ${escapeMarkdownV2(new Date().toLocaleString('vi-VN'))}_`;
    return resultText;
  }

  /**
   * Lấy partner wallet address
   */
  getPartnerWalletAddress(): string {
    return (
      this.configService.get<string>('WALLET_DEPOSIT_MASTER_FUND') ||
      'address not found'
    );
  }

  /**
   * Kiểm tra xem user có được authorize không
   */
  isAuthorizedUser(chatId: number): boolean {
    const telegramChatId = this.configService.get<string>('TELEGRAM_CHAT_ID');
    return Boolean(
      telegramChatId && chatId.toString() === telegramChatId.toString(),
    );
  }
}
