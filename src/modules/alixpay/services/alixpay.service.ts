import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { escapeMarkdownV2 } from '@shared/message_builder';
import { DiscordWebhookService } from '@shared/services/discord-webhook.service';
import { MasterFundConfigService } from './master-fund-config.service';

export interface MasterFundResponse {
  success: boolean;
  message: string;
  data?: {
    balance: number;
    available: number;
    reserved: number;
    credit: number;
    debit: number;
    currency?: string;
    wallets?: Array<{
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
    private masterFundConfigService: MasterFundConfigService,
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
    // Kiểm tra config
    if (!this.apiUrl) {
      const errorMsg = 'API URL is not configured';
      await this.discordWebhook.auditWebhook(
        'MasterFund config error',
        errorMsg,
        { apiUrl: this.apiUrl, token: this.token ? 'configured' : 'missing' },
      );
      return {
        success: false,
        message: errorMsg,
      };
    }

    // Kiểm tra token
    if (!this.token) {
      const errorMsg = 'API Token is not configured';
      this.logger.error(errorMsg);
      await this.discordWebhook.auditWebhook(
        'MasterFund config error',
        errorMsg,
        { apiUrl: this.apiUrl, token: 'missing' },
      );
      return {
        success: false,
        message: errorMsg,
      };
    }

    let response: Response;
    try {
      response = await fetch(this.apiUrl, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${this.token}`,
          'Content-Type': 'application/json',
        },
      });
    } catch (fetchError) {
      const errorMsg = `Lỗi kết nối API: ${(fetchError as Error).message}`;
      this.logger.error(errorMsg);
      await this.discordWebhook.auditWebhook(
        'MasterFund connection error',
        errorMsg,
        {
          apiUrl: this.apiUrl,
          error: (fetchError as Error).message,
        },
      );
      return {
        success: false,
        message: errorMsg,
      };
    }

    // Kiểm tra content-type
    const contentType = response.headers.get('content-type');
    if (!contentType || !contentType.includes('application/json')) {
      const textResponse = await response.text();
      const errorMsg = `API trả về không phải JSON. Content-Type: ${contentType}, Status: ${response.status}`;
      this.logger.error(errorMsg);
      this.logger.error(`Response preview: ${textResponse.substring(0, 200)}`);

      await this.discordWebhook.auditWebhook(
        'MasterFund invalid response',
        errorMsg,
        {
          apiUrl: this.apiUrl,
          status: response.status,
          contentType,
          responsePreview: textResponse.substring(0, 500),
        },
      );

      return {
        success: false,
        message: errorMsg,
      };
    }

    // Parse JSON
    let data: any;
    try {
      data = await response.json();
    } catch (parseError) {
      const textResponse = await response.text();
      const errorMsg = `Lỗi parse JSON từ API. Response không phải JSON hợp lệ.`;
      this.logger.error(errorMsg, parseError);
      this.logger.error(`Response preview: ${textResponse.substring(0, 200)}`);

      await this.discordWebhook.auditWebhook(
        'MasterFund JSON parse error',
        errorMsg,
        {
          apiUrl: this.apiUrl,
          status: response.status,
          contentType,
          parseError: (parseError as Error).message,
          responsePreview: textResponse.substring(0, 500),
        },
      );

      return {
        success: false,
        message: `${errorMsg}: ${(parseError as Error).message}`,
      };
    }

    // Kiểm tra HTTP status
    if (!response.ok) {
      // Lấy thông tin chi tiết từ response body (đã được parse ở trên)
      let errorDetails = '';
      if (data) {
        if (typeof data === 'object') {
          errorDetails = JSON.stringify(data);
        } else {
          errorDetails = String(data);
        }
      }

      const errorMsg = `HTTP error! status: ${response.status}`;
      this.logger.error(errorMsg);
      if (errorDetails) {
        this.logger.error(`Error details: ${errorDetails}`);
      }

      // Xử lý đặc biệt cho lỗi 401 (Unauthorized)
      if (response.status === 401) {
        const authErrorMsg =
          'Lỗi xác thực API: Token không hợp lệ hoặc đã hết hạn. Vui lòng kiểm tra lại TOKEN_MASTERFUND_VINACHAIN trong file .env';
        this.logger.error(authErrorMsg);
        await this.discordWebhook.auditWebhook(
          'MasterFund Authentication Error (401)',
          authErrorMsg,
          {
            apiUrl: this.apiUrl,
            status: response.status,
            statusText: response.statusText,
            token: this.token ? `${this.token.substring(0, 10)}...` : 'missing',
            errorDetails: errorDetails
              ? errorDetails.substring(0, 500)
              : 'No error details',
            apiResponse: data,
          },
        );
        return {
          success: false,
          message: authErrorMsg,
        };
      }

      await this.discordWebhook.auditWebhook(
        'MasterFund HTTP error',
        errorMsg,
        {
          apiUrl: this.apiUrl,
          status: response.status,
          statusText: response.statusText,
          token: this.token ? `${this.token.substring(0, 10)}...` : 'missing',
          errorDetails: errorDetails
            ? errorDetails.substring(0, 500)
            : 'No error details',
          apiResponse: data,
        },
      );

      const userMessage = errorDetails
        ? `${errorMsg}. Chi tiết: ${errorDetails.substring(0, 200)}`
        : errorMsg;
      return {
        success: false,
        message: userMessage,
      };
    }

    // Kiểm tra success từ API
    const isSuccess = data.success === true;

    // Xử lý trường hợp hết tiền (unprocessable_entity - 422)
    if (
      !isSuccess &&
      data.code === 'unprocessable_entity' &&
      data.httpCode === 422
    ) {
      this.logger.log(
        'Master fund does not have enough balance - returning all zeros',
      );
      await this.discordWebhook.auditWebhook(
        'MasterFund no balance',
        data.message || 'Master fund does not have enough balance',
        {
          apiUrl: this.apiUrl,
          status: response.status,
          apiResponse: data,
        },
      );

      // Lấy credit và debit từ config (có thể có giá trị từ lần trước)
      const { credit, debit } =
        await this.masterFundConfigService.getCreditDebit();

      // Lấy reserved từ DB (lần cuối) để không mất thông tin khi API trả về 0
      const reservedFromDb =
        await this.masterFundConfigService.getReserveAmount();

      // Trả về balance, available, reserved = 0 (available vẫn tính credit - debit)
      const available = 0 + credit - debit;

      return {
        success: true,
        message: 'Thành công',
        data: {
          balance: 0,
          available,
          reserved: reservedFromDb, // Dùng reserved từ DB
          credit,
          debit,
          currency: 'USDT',
        },
      };
    }

    // Xử lý các lỗi khác
    if (!isSuccess) {
      this.logger.error('API returned error');
      await this.discordWebhook.auditWebhook(
        'MasterFund API error',
        `API returned error: ${data.message || 'Unknown error'}`,
        {
          apiUrl: this.apiUrl,
          token: this.token ? 'configured' : 'missing',
          apiResponse: data,
          isSuccess: false,
        },
      );
      return {
        success: false,
        message: `API returned error: ${data.message || 'Unknown error'}`,
      };
    }

    // Parse data từ API response (chỉ khi success = true)
    const fundInfo = data.data;
    if (!fundInfo) {
      const errorMsg = 'API response không có data';
      this.logger.error(errorMsg);
      await this.discordWebhook.auditWebhook('MasterFund API error', errorMsg, {
        apiUrl: this.apiUrl,
        apiResponse: data,
      });
      return {
        success: false,
        message: errorMsg,
      };
    }

    const balance = fundInfo?.balance ?? 0;
    const rawAvailable = fundInfo?.available ?? 0;
    const reserved = fundInfo?.reserved ?? 0;

    // Lấy credit và debit từ config
    const { credit, debit } =
      await this.masterFundConfigService.getCreditDebit();

    // Tính available sau khi cộng credit và trừ debit
    const available = rawAvailable + credit - debit;

    this.logger.log(
      `Available calculation: raw=${rawAvailable}, credit=${credit}, debit=${debit}, final=${available}`,
    );

    // Bắn audit cho success
    await this.discordWebhook.auditWebhook(
      'MasterFund API success',
      'Vinachain API call successful',
      {
        apiUrl: this.apiUrl,
        token: this.token ? 'configured' : 'missing',
        apiResponse: data,
        isSuccess: true,
      },
    );

    // Chỉ lưu reserved vào DB khi API thành công và có data
    if (reserved > 0) {
      try {
        await this.masterFundConfigService.updateReserveAmount(
          reserved,
          'system',
        );
        this.logger.log(`Updated reserve amount to ${reserved} from API`);
      } catch (dbError) {
        this.logger.error('Error updating reserve amount in DB:', dbError);
        // Không throw error, chỉ log vì đây không phải lỗi nghiêm trọng
      }
    }

    return {
      success: true,
      message: 'Thành công',
      data: {
        balance,
        available,
        reserved,
        credit,
        debit,
        currency: 'USDT',
      },
    };
  }

  /**
   * Tạo message đơn giản hiển thị balance, available, reserved
   * @param isAdmin - Nếu true thì hiển thị cả tổng số dư (balance) và credit/debit
   */
  buildSimpleMasterFundMessage(
    balance: number,
    available: number,
    reserved: number,
    credit: number,
    debit: number,
    currency: string = 'USDT',
    isAdmin: boolean = false,
  ): string {
    const header = escapeMarkdownV2('Số dư quỹ đối ứng quốc tế');
    const currencyLabel = escapeMarkdownV2('Đồng tiền:');
    const balanceLabel = escapeMarkdownV2('Tổng số dư:');
    const availableLabel = escapeMarkdownV2('Số dư khả dụng:');
    const reservedLabel = escapeMarkdownV2('Số dư dự trữ:');
    const creditLabel = escapeMarkdownV2('Credit (cộng):');
    const debitLabel = escapeMarkdownV2('Debit (trừ):');
    const noteLabel = escapeMarkdownV2(
      'Lưu ý: Credit và Debit được sử dụng để điều chỉnh số dư khả dụng, không phải là số dư thực tế. \nKhi thông tin toàn là 0 thì do API trả về 0.',
    );
    const note2Label = escapeMarkdownV2(
      'lưu ý 2: credit và debit chỉ hiệu lực khi số dư Alixpay > ',
    );
    const adviceLabel = escapeMarkdownV2(
      'Lời khuyên: hãy để số dư Alixpay > 0 để credit và debit hiệu lực',
    );
    const lastUpdate = escapeMarkdownV2('Cập nhật lần cuối:');



    // Format các giá trị
    const safeCurrency = currency || 'USDT';
    const formattedBalance = (balance ?? 0).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    const formattedAvailable = (available ?? 0).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    const formattedReserved = (reserved ?? 0).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    const formattedCredit = (credit ?? 0).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    const formattedDebit = (debit ?? 0).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });

    let message =
      `${header}\n\n` +
      `*${currencyLabel}* ${escapeMarkdownV2(safeCurrency)}\n`;

    // Admin: hiển thị cả tổng số dư, reserved, credit, debit
    if (isAdmin) {
      message += `*${balanceLabel}* ${escapeMarkdownV2(formattedBalance)} ${escapeMarkdownV2(safeCurrency)}\n`;
      message += `*${availableLabel}* ${escapeMarkdownV2(formattedAvailable)} ${escapeMarkdownV2(safeCurrency)}\n`;
      message += `*${reservedLabel}* ${escapeMarkdownV2(formattedReserved)} ${escapeMarkdownV2(safeCurrency)}\n`;
      message += `*${creditLabel}* ${escapeMarkdownV2(formattedCredit)} ${escapeMarkdownV2(safeCurrency)}\n`;
      message += `*${debitLabel}* ${escapeMarkdownV2(formattedDebit)} ${escapeMarkdownV2(safeCurrency)}\n\n`;
      message += `*${noteLabel}*\n`;
      message += `*${note2Label} ${escapeMarkdownV2(formattedReserved)} ${escapeMarkdownV2(safeCurrency)}*\n`;
      message += `_${lastUpdate} ${escapeMarkdownV2(new Date().toLocaleString('vi-VN'))}_`;
      message += `*${adviceLabel}*\n`;
      return message;
    }

    if (available < 0) {
      message += `*${availableLabel}* 0 ${escapeMarkdownV2(safeCurrency)}\n`;
      `_${lastUpdate} ${escapeMarkdownV2(new Date().toLocaleString('vi-VN'))}_`;
      return message;
    }


    message +=
      `*${availableLabel}* ${escapeMarkdownV2(formattedAvailable)} ${escapeMarkdownV2(safeCurrency)}\n` +
      `_${lastUpdate} ${escapeMarkdownV2(new Date().toLocaleString('vi-VN'))}_`;
      
    
    return message;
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
