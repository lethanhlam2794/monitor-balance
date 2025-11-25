import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DiscordWebhookService } from '@shared/services/discord-webhook.service';
import { ethers } from 'ethers';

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

export interface TransfiToken {
  symbol: string;
  network: string;
  logo: string;
  description: string;
  cryptoTicker: string;
}

export interface TransfiListTokensResponse {
  success: boolean;
  message: string;
  data?: TransfiToken[];
}

export interface TransfiCryptoPrefundResponse {
  success: boolean;
  message: string;
  data?: {
    walletAddress: string;
    cryptoTicker: string;
  };
}

export interface TransfiCreatePrefundResponse {
  success: boolean;
  message: string;
  data?: any;
}

@Injectable()
export class TransfiHoldstationService {
  private readonly logger = new Logger(TransfiHoldstationService.name);
  private readonly apiUrl = 'https://api.transfi.com/v2/balance';
  private readonly baseApiUrl: string;
  private readonly username: string;
  private readonly password: string;
  private readonly mid: string;
  private readonly provider: ethers.providers.JsonRpcProvider;
  private readonly USDT_ABI = [
    'function balanceOf(address) view returns (uint256)',
  ];

  constructor(
    private configService: ConfigService,
    private discordWebhook: DiscordWebhookService,
  ) {
    this.baseApiUrl =
      this.configService.get<string>('TRANSFI_API_URL') ||
      'https://api.transfi.com/v2';
    this.username =
      this.configService.get<string>('TRANSFI_PARTNER_USERNAME') || '';
    this.password =
      this.configService.get<string>('TRANSFI_PARTNER_PASSWORD') || '';
    this.mid = this.configService.get<string>('TRANSFI_MID') || 'GOEYFL_NA_NA';

    // Khởi tạo provider cho blockchain
    const rpcUrl =
      this.configService.get<string>('BSC_RPC_URL') ||
      'https://bsc-dataseed.bnbchain.org';
    this.provider = new ethers.providers.JsonRpcProvider(rpcUrl);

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
   * Lấy balance từ blockchain cho Holdstation wallet
   */
  async getHoldstationBalanceFromBlockchain(): Promise<{
    success: boolean;
    balance?: number;
    error?: string;
  }> {
    try {
      const walletAddress =
        this.configService.get<string>('ADDRESS_HOLDSTATION') || '';
      const contractAddress =
        this.configService.get<string>('CONTRACT_ADDRESS_USDT') || '';

      if (!walletAddress) {
        this.logger.warn('ADDRESS_HOLDSTATION not configured');
        return {
          success: false,
          error: 'ADDRESS_HOLDSTATION not configured',
        };
      }

      if (!contractAddress) {
        this.logger.warn('CONTRACT_ADDRESS_USDT not configured');
        return {
          success: false,
          error: 'CONTRACT_ADDRESS_USDT not configured',
        };
      }

      const usdtContract = new ethers.Contract(
        contractAddress,
        this.USDT_ABI,
        this.provider,
      );

      const rawBalance = await usdtContract.balanceOf(walletAddress);
      const balanceFormatted = parseFloat(
        ethers.utils.formatUnits(rawBalance, 18),
      );

      this.logger.log(
        `Holdstation balance fetched from blockchain: ${balanceFormatted} USDT`,
      );

      return {
        success: true,
        balance: balanceFormatted,
      };
    } catch (error) {
      this.logger.error(
        'Error fetching Holdstation balance from blockchain:',
        error,
      );
      return {
        success: false,
        error: (error as any)?.message || String(error),
      };
    }
  }

  /**
   * Tạo message hiển thị thông tin balance (dùng HTML format)
   */
  async buildBalanceMessage(
    balanceArray: TransfiBalanceItem[],
    date: string,
    userRole?: string,
  ): Promise<string> {
    const header = '<b>Số dư quỹ đối ứng nội địa</b>';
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

    // Format các giá trị số dư riêng biệt
    const availableBalance = this.formatAmount(
      balance.totalAvailablePrefundingBalance,
    );
    const payoutInTransitBalance = this.formatAmount(
      balance.totalPayoutInTransitBalance,
    );
    const payoutAmount = this.formatAmount(balance.totalPayoutAmount);

    const blockchainBalance = await this.getHoldstationBalanceFromBlockchain();
    const blockchainBalanceFormatted = this.formatAmount(
      blockchainBalance.balance ?? 0,
    );

    const partnerDepositHoldAddress =
      this.configService.get<string>('PARTNER_DEPOSIT_HOLD') || '';

    // Hiển thị từng giá trị riêng biệt
    message += `<b>Số dư khả dụng:</b> ${blockchainBalanceFormatted} ${currency}\n`;
    message += `<b>Số dư đang trong quá trình chi:</b> ${availableBalance} ${currency}\n`;
    message += `<b>Tổng số tiền đã chi:</b> Đang cập nhật...\n\n`;
    message += `<b>Địa chỉ nạp quỹ nội địa: </b> ${partnerDepositHoldAddress}\n`;

    message += `<i><b>${lastUpdateLabel}:</b> ${formattedDate}</i>`;

    return message;
  }

  /**
   * Tạo Basic Auth header
   */
  private getAuthHeaders(): { [key: string]: string } {
    const credentials = Buffer.from(
      `${this.username}:${this.password}`,
    ).toString('base64');
    return {
      MID: this.mid,
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: `Basic ${credentials}`,
    };
  }

  /**
   * Lấy danh sách token hỗ trợ nạp
   */
  async listTokens(): Promise<TransfiListTokensResponse> {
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

      const url = `${this.baseApiUrl}/config/list-tokens?direction=deposit&limit=100&page=1`;
      const response = await fetch(url, {
        method: 'GET',
        headers: this.getAuthHeaders(),
      });

      if (!response.ok) {
        const errorMsg = `HTTP error! status: ${response.status}`;
        this.logger.error(errorMsg);

        await this.discordWebhook.auditWebhook('Transfi HTTP error', errorMsg, {
          apiUrl: url,
          status: response.status,
          statusText: response.statusText,
          mid: this.mid,
        });

        throw new Error(errorMsg);
      }

      const data = await response.json();

      // Log raw response để debug
      this.logger.log('Raw API response:', JSON.stringify(data, null, 2));

      // Parse response - có thể là array trực tiếp hoặc object với data property
      let tokens: TransfiToken[] = [];

      if (Array.isArray(data)) {
        // Response là array trực tiếp
        tokens = data;
      } else if (data?.data && Array.isArray(data.data)) {
        // Response có structure { data: [...] }
        tokens = data.data;
      } else if (data?.tokens && Array.isArray(data.tokens)) {
        // Response có structure { tokens: [...] }
        tokens = data.tokens;
      } else if (data?.results && Array.isArray(data.results)) {
        // Response có pagination structure { results: [...] }
        tokens = data.results;
      } else {
        this.logger.warn('Unexpected API response structure:', data);
      }

      this.logger.log(`Parsed ${tokens.length} tokens from API`);

      // Audit webhook để track response (không gửi rawResponse vì có thể quá lớn)
      await this.discordWebhook.auditWebhook(
        'Transfi list tokens success',
        `Fetched ${tokens.length} tokens`,
        {
          apiUrl: url,
          mid: this.mid,
          tokenCount: tokens.length,
          // Chỉ gửi sample tokens để tránh payload quá lớn
          sampleTokens: tokens.slice(0, 5).map((t) => ({
            symbol: t.symbol,
            network: t.network,
            cryptoTicker: t.cryptoTicker,
          })),
        },
      );

      return {
        success: true,
        message: 'Thành công',
        data: tokens,
      };
    } catch (error) {
      this.logger.error('Error fetching Transfi tokens:', error);

      await this.discordWebhook.auditWebhook(
        'Transfi exception',
        'Unexpected exception in listTokens',
        {
          apiUrl: `${this.baseApiUrl}/config/list-tokens`,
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
   * Lấy địa chỉ ví cần nạp cho token
   */
  async getCryptoPrefundWallet(
    cryptoTicker: string,
  ): Promise<TransfiCryptoPrefundResponse> {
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

      const url = `${this.baseApiUrl}/prefunds/crypto-prefund`;
      const response = await fetch(url, {
        method: 'POST',
        headers: this.getAuthHeaders(),
        body: JSON.stringify({
          cryptoTicker,
        }),
      });

      if (!response.ok) {
        const errorMsg = `HTTP error! status: ${response.status}`;
        this.logger.error(errorMsg);

        await this.discordWebhook.auditWebhook('Transfi HTTP error', errorMsg, {
          apiUrl: url,
          status: response.status,
          statusText: response.statusText,
          mid: this.mid,
          cryptoTicker,
        });

        throw new Error(errorMsg);
      }

      const data = await response.json();

      return {
        success: true,
        message: 'Thành công',
        data: {
          walletAddress: data.walletAddress || '',
          cryptoTicker: data.cryptoTicker || cryptoTicker,
        },
      };
    } catch (error) {
      this.logger.error('Error fetching crypto prefund wallet:', error);

      await this.discordWebhook.auditWebhook(
        'Transfi exception',
        'Unexpected exception in getCryptoPrefundWallet',
        {
          apiUrl: `${this.baseApiUrl}/prefunds/crypto-prefund`,
          mid: this.mid,
          cryptoTicker,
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
   * Tạo crypto prefund (nạp tiền)
   */
  async createCryptoPrefund(
    cryptoTicker: string,
    amount: number,
    sendersWalletAddress: string,
    partnerId: string,
    balanceCurrency: string = 'USDT',
  ): Promise<TransfiCreatePrefundResponse> {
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

      const url = `${this.baseApiUrl}/prefunds/create-crypto-prefund`;
      const response = await fetch(url, {
        method: 'POST',
        headers: this.getAuthHeaders(),
        body: JSON.stringify({
          cryptoTicker,
          amount,
          sendersWalletAddress,
          partnerId,
          balanceCurrency,
        }),
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        const errorMsg = `HTTP error! status: ${response.status}, message: ${errorData.message || response.statusText}`;
        this.logger.error(errorMsg);

        await this.discordWebhook.auditWebhook('Transfi HTTP error', errorMsg, {
          apiUrl: url,
          status: response.status,
          statusText: response.statusText,
          mid: this.mid,
          cryptoTicker,
          amount,
          sendersWalletAddress,
          errorData,
        });

        throw new Error(errorMsg);
      }

      const data = await response.json();

      await this.discordWebhook.auditWebhook(
        'Transfi create prefund success',
        'Crypto prefund created successfully',
        {
          apiUrl: url,
          mid: this.mid,
          cryptoTicker,
          amount,
          sendersWalletAddress,
          partnerId,
          response: data,
        },
      );

      return {
        success: true,
        message: 'Tạo prefund thành công',
        data,
      };
    } catch (error) {
      this.logger.error('Error creating crypto prefund:', error);

      await this.discordWebhook.auditWebhook(
        'Transfi exception',
        'Unexpected exception in createCryptoPrefund',
        {
          apiUrl: `${this.baseApiUrl}/prefunds/create-crypto-prefund`,
          mid: this.mid,
          cryptoTicker,
          amount,
          sendersWalletAddress,
          error: (error as any)?.message || String(error),
        },
      );

      return {
        success: false,
        message: `Error: ${error.message}`,
      };
    }
  }
}
