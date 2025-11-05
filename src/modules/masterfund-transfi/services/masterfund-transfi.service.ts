import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DiscordWebhookService } from '@shared/services/discord-webhook.service';

export interface TransfiBalanceItem {
  currency: string;
  _id: string;
  totalCollectionsAmount: number;
  totalPayoutAmount: number;
  totalSettledAmount: number;
  totalUnsettledAmount: number;
  totalAvailablePrefundingBalance: number;
  totalPayoutFee: number;
  totalPayoutInTransitBalance: number;
}

export interface TransfiBalanceResponse {
  success: boolean;
  message: string;
  data?: {
    balance: TransfiBalanceItem[];
    date: string;
  };
}

@Injectable()
export class MasterFundTransfiService {
  private readonly logger = new Logger(MasterFundTransfiService.name);
  private readonly apiUrl = 'https://api.transfi.com/v2/balance';
  private readonly username: string;
  private readonly password: string;
  private readonly mid: string;

  constructor(
    private configService: ConfigService,
    private discordWebhook: DiscordWebhookService,
  ) {
    this.username =
      this.configService.get<string>('TRANSFI_PARTNER_USERNAME') || '';
    this.password =
      this.configService.get<string>('TRANSFI_PARTNER_PASSWORD') || '';
    this.mid = this.configService.get<string>('TRANSFI_MID') || 'GOEYFL_NA_NA';

    // Log khi khởi tạo để debug
    if (!this.username || !this.password) {
      this.logger.warn(
        'Transfi credentials not configured. Please set TRANSFI_PARTNER_USERNAME and TRANSFI_PARTNER_PASSWORD in .env file',
      );
    } else {
      this.logger.log('Transfi credentials loaded successfully');
    }
  }

  /**
   * Lấy thông tin balance từ Transfi API
   */
  async getBalance(): Promise<TransfiBalanceResponse> {
    try {
      if (!this.username || !this.password) {
        const errorMsg = 'Transfi credentials not configured';
        await this.discordWebhook.auditWebhook(
          'Transfi config error',
          errorMsg,
          {
            username: this.username ? 'configured' : 'missing',
            password: this.password ? 'configured' : 'missing',
            mid: this.mid,
          },
        );
        throw new Error(errorMsg);
      }

      // Tạo Basic Auth header
      const credentials = Buffer.from(
        `${this.username}:${this.password}`,
      ).toString('base64');

      const response = await fetch(this.apiUrl, {
        method: 'GET',
        headers: {
          MID: this.mid,
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Basic ${credentials}`,
        },
      });

      if (!response.ok) {
        const errorMsg = `HTTP error! status: ${response.status}`;
        this.logger.error(errorMsg);

        await this.discordWebhook.auditWebhook('Transfi HTTP error', errorMsg, {
          apiUrl: this.apiUrl,
          status: response.status,
          statusText: response.statusText,
          mid: this.mid,
        });

        throw new Error(errorMsg);
      }

      const data = await response.json();

      // Bắn audit cho response
      const isSuccess = response.ok;
      await this.discordWebhook.auditWebhook(
        isSuccess ? 'Transfi API success' : 'Transfi API error',
        isSuccess
          ? 'Transfi API call successful'
          : `API returned error: ${data.message || 'Unknown error'}`,
        {
          apiUrl: this.apiUrl,
          mid: this.mid,
          apiResponse: data,
          isSuccess,
        },
      );

      // Parse response - balance là array
      const balanceArray = data.balance || [];
      const date = data.date || '';

      if (!balanceArray || balanceArray.length === 0) {
        return {
          success: false,
          message: 'Không tìm thấy thông tin balance',
        };
      }

      return {
        success: true,
        message: 'Thành công',
        data: {
          balance: balanceArray,
          date,
        },
      };
    } catch (error) {
      this.logger.error('Error fetching Transfi balance:', error);

      await this.discordWebhook.auditWebhook(
        'Transfi exception',
        'Unexpected exception in getBalance',
        {
          apiUrl: this.apiUrl,
          mid: this.mid,
          error: (error as any)?.message || String(error),
        },
      );

      return {
        success: false,
        message: `Error: ${error.message}`,
      };
    }
  }

  /**
   * Format số tiền (format cho MarkdownV2 - không dùng dấu phẩy, chỉ dùng dấu chấm)
   */
  private formatAmount(amount: number): string {
    // Format với dấu chấm làm phân cách thập phân và không có dấu phẩy
    return amount.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 6,
      useGrouping: false, // Không dùng dấu phẩy phân cách hàng nghìn
    });
  }

  /**
   * Escape HTML entities
   */
  private escapeHtml(text: string): string {
    return text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  /**
   * Tạo message hiển thị thông tin balance (dùng HTML format)
   */
  buildBalanceMessage(
    balanceArray: TransfiBalanceItem[],
    date: string,
    userRole?: string,
  ): string {
    const header = '💰 <b>Master Fund Transfi Balance</b>';
    const lastUpdateLabel = 'Cập nhật';

    let message = `${header}\n\n`;

    // Lấy balance đầu tiên (thường chỉ có 1 currency)
    const balance = balanceArray[0];
    if (!balance) {
      return message + '❌ Không tìm thấy thông tin balance';
    }

    const currency = this.escapeHtml(balance.currency || 'USDT');
    const formattedDate = this.escapeHtml(
      date || new Date().toLocaleString('vi-VN'),
    );

    // User/Advanced User: chỉ hiển thị 2 field
    if (userRole !== 'ADMIN' && userRole !== 'DEV') {
      const availableBalance = this.formatAmount(
        balance.totalAvailablePrefundingBalance,
      );
      const payoutAmount = this.formatAmount(balance.totalPayoutAmount);

      message += `<b>Tiền tệ:</b> ${currency}\n\n`;
      message += `<b>Số dư khả dụng:</b> ${availableBalance} ${currency}\n`;
      message += `<b>Tổng số tiền đã chi:</b> ${payoutAmount} ${currency}\n\n`;
      message += `<i><b>${lastUpdateLabel}:</b> ${formattedDate}</i>`;
    } else {
      // Admin/Dev: hiển thị đầy đủ
      message += `<b>Tiền tệ:</b> ${currency}\n\n`;
      message += `<b>Số dư khả dụng:</b> ${this.formatAmount(balance.totalAvailablePrefundingBalance)} ${currency}\n`;
      message += `<b>Tổng số tiền đã chi:</b> ${this.formatAmount(balance.totalPayoutAmount)} ${currency}\n`;
      message += `<b>Tổng số tiền thu được:</b> ${this.formatAmount(balance.totalCollectionsAmount)} ${currency}\n`;
      message += `<b>Tổng số tiền đã thanh toán:</b> ${this.formatAmount(balance.totalSettledAmount)} ${currency}\n`;
      message += `<b>Tổng số tiền chưa thanh toán:</b> ${this.formatAmount(balance.totalUnsettledAmount)} ${currency}\n`;
      message += `<b>Tổng phí chi:</b> ${this.formatAmount(balance.totalPayoutFee)} ${currency}\n`;
      message += `<b>Số dư đang trong quá trình chi:</b> ${this.formatAmount(balance.totalPayoutInTransitBalance)} ${currency}\n\n`;
      message += `<i><b>${lastUpdateLabel}:</b> ${formattedDate}</i>`;
    }

    return message;
  }
}
