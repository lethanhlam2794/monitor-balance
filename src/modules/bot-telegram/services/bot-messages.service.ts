// Import các thư viện cần thiết
import { Injectable, Logger, Inject, forwardRef } from '@nestjs/common';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import type { Cache } from 'cache-manager';

// Import services
import { BuyCardControllerService } from '../../balance-bsc/controllers/buy-card.controller';
import { PartnerControllerService } from '../../balance-bsc/controllers/partner.controller';
import { AlixpayControllerService } from '../../alixpay/controllers/alixpay.controller';
import { MasterFundMonitoringService } from '../../cron/services/master-fund-monitoring.service';
import { getMessage, BotMessages } from '@shared/enums/bot-messages.enum';
import { escapeMarkdownV2 } from '@shared/message_builder';
import { BotCoreService } from './bot-core.service';
import { BotHelpersService } from './bot-helpers.service';

// Constants
const CACHE_TIMEOUT = 5 * 60 * 1000; // 5 minutes

/**
 * Service xử lý các regular message inputs (threshold, credit/debit, deposit, etc.)
 */
@Injectable()
export class BotMessagesService {
  private readonly logger = new Logger(BotMessagesService.name);

  constructor(
    private buyCardControllerService: BuyCardControllerService,
    private partnerControllerService: PartnerControllerService,
    private alixpayControllerService: AlixpayControllerService,
    @Inject(forwardRef(() => MasterFundMonitoringService))
    private masterFundMonitoringService: MasterFundMonitoringService,
    @Inject(CACHE_MANAGER) private cacheManager: Cache,
    private botCoreService: BotCoreService,
    private botHelpersService: BotHelpersService,
  ) {}

  /**
   * Xử lý threshold selection
   */
  async handleThresholdSelection(
    chatId: number,
    userId: number,
    threshold: number,
  ): Promise<void> {
    try {
      const selectedPartner = await this.cacheManager.get<string>(
        `selected_partner:${userId}`,
      );
      const result = await this.buyCardControllerService.setReminder(
        userId,
        threshold,
        30,
        selectedPartner || undefined,
      );
      await this.botCoreService.sendMessage(chatId, result.message);
    } catch (error) {
      this.logger.error('Error in handleThresholdSelection:', error);
      await this.botCoreService.sendMessage(
        chatId,
        getMessage(BotMessages.ERROR_GENERAL),
      );
    }
  }

  /**
   * Xử lý custom threshold request
   */
  async handleCustomThresholdRequest(
    chatId: number,
    userId: number,
  ): Promise<void> {
    try {
      await this.cacheManager.set(
        `waiting_threshold:${userId}`,
        true,
        CACHE_TIMEOUT,
      );
      const selectedPartner = await this.cacheManager.get<string>(
        `selected_partner:${userId}`,
      );
      let partnerLabel = 'Buy Card Fund';
      if (selectedPartner) {
        try {
          const partner =
            await this.partnerControllerService.getPartnerByName(
              selectedPartner,
            );
          if (partner?.displayName) {
            partnerLabel = partner.displayName.replace(
              /[_*\[\]()~`>#+=|{}.!-]/g,
              '\\$&',
            );
          } else {
            partnerLabel = selectedPartner;
          }
        } catch {}
      }
      await this.botCoreService.sendMessage(
        chatId,
        `*Nhập ngưỡng tùy chỉnh*\n\nVui lòng nhập số USDT cho ngưỡng cảnh báo \\ (ví dụ: 1500\\ )\n\nBot sẽ gửi thông báo khi số dư ${partnerLabel} xuống dưới ngưỡng này\\.`,
      );
    } catch (error) {
      this.logger.error('Error in handleCustomThresholdRequest:', error);
      await this.botCoreService.sendMessage(
        chatId,
        getMessage(BotMessages.ERROR_GENERAL),
      );
    }
  }

  /**
   * Xử lý custom threshold input
   */
  async handleCustomThresholdInput(
    chatId: number,
    userId: number,
    input: string,
  ): Promise<void> {
    try {
      await this.cacheManager.del(`waiting_threshold:${userId}`);
      const threshold = this.botHelpersService.parseThresholdInput(input);

      const validationError =
        this.botHelpersService.validateThreshold(threshold);
      if (validationError) {
        await this.botCoreService.sendMessage(chatId, validationError);
        return;
      }

      const selectedPartner = await this.cacheManager.get<string>(
        `selected_partner:${userId}`,
      );

      const result = await this.buyCardControllerService.setReminder(
        userId,
        threshold,
        30,
        selectedPartner || undefined,
      );
      await this.botCoreService.sendMessage(chatId, result.message);
    } catch (error) {
      this.logger.error('Error in handleCustomThresholdInput:', error);
      await this.botCoreService.sendMessage(
        chatId,
        getMessage(BotMessages.ERROR_GENERAL),
      );
    }
  }

  /**
   * Xử lý master threshold selection
   */
  async handleMasterThresholdSelection(
    chatId: number,
    userId: number,
    threshold: number,
  ): Promise<void> {
    try {
      await this.cacheManager.set(
        `master_threshold:${userId}`,
        threshold,
        CACHE_TIMEOUT,
      );
      const message = `*Chọn khoảng thời gian kiểm tra*

Ngưỡng: ${threshold} USDT

Chọn tần suất kiểm tra:`;

      await this.botCoreService.sendMessageWithKeyboard(
        chatId,
        message,
        this.botHelpersService.createIntervalKeyboard(),
      );
    } catch (error) {
      this.logger.error('Error in handleMasterThresholdSelection:', error);
      await this.botCoreService.sendMessage(
        chatId,
        getMessage(BotMessages.ERROR_GENERAL),
      );
    }
  }

  /**
   * Xử lý master custom threshold request
   */
  async handleMasterCustomThresholdRequest(
    chatId: number,
    userId: number,
  ): Promise<void> {
    try {
      await this.cacheManager.set(
        `waiting_master_threshold:${userId}`,
        true,
        CACHE_TIMEOUT,
      );
      await this.botCoreService.sendMessage(
        chatId,
        `*Nhập ngưỡng tùy chỉnh cho quỹ đối ứng quốc tế*

Vui lòng nhập số USDT cho ngưỡng cảnh báo \\(ví dụ: 2000\\)

Bot sẽ gửi thông báo khi số dư quỹ đối ứng quốc tế xuống dưới ngưỡng này\\.`,
      );
    } catch (error) {
      this.logger.error('Error in handleMasterCustomThresholdRequest:', error);
      await this.botCoreService.sendMessage(
        chatId,
        getMessage(BotMessages.ERROR_GENERAL),
      );
    }
  }

  /**
   * Xử lý master custom threshold input
   */
  async handleMasterCustomThresholdInput(
    chatId: number,
    userId: number,
    input: string,
  ): Promise<void> {
    try {
      await this.cacheManager.del(`waiting_master_threshold:${userId}`);
      const threshold = this.botHelpersService.parseThresholdInput(input);

      const validationError =
        this.botHelpersService.validateThreshold(threshold);
      if (validationError) {
        await this.botCoreService.sendMessage(
          chatId,
          validationError.replace('1500', '2000'),
        );
        return;
      }

      await this.cacheManager.set(
        `master_threshold:${userId}`,
        threshold,
        CACHE_TIMEOUT,
      );
      const message = `*Chọn khoảng thời gian kiểm tra*

Ngưỡng: ${threshold} USDT

Chọn tần suất kiểm tra:`;

      await this.botCoreService.sendMessageWithKeyboard(
        chatId,
        message,
        this.botHelpersService.createIntervalKeyboard(),
      );
    } catch (error) {
      this.logger.error('Error in handleMasterCustomThresholdInput:', error);
      await this.botCoreService.sendMessage(
        chatId,
        getMessage(BotMessages.ERROR_GENERAL),
      );
    }
  }

  /**
   * Xử lý master interval selection
   */
  async handleMasterIntervalSelection(
    chatId: number,
    userId: number,
    intervalMinutes: number,
  ): Promise<void> {
    try {
      const threshold = await this.cacheManager.get<number>(
        `master_threshold:${userId}`,
      );

      if (!threshold) {
        await this.botCoreService.sendMessage(
          chatId,
          '❌ Đã hết thời gian chờ. Vui lòng bắt đầu lại.',
        );
        return;
      }

      await this.cacheManager.del(`master_threshold:${userId}`);
      const success =
        await this.masterFundMonitoringService.addMasterFundReminder(
          userId,
          threshold,
          intervalMinutes,
        );

      const message = success
        ? `**✅ Đã đặt nhắc nhở quỹ đối ứng quốc tế thành công!**

**Ngưỡng cảnh báo:** ${threshold} USDT
**Khoảng cách kiểm tra:** ${intervalMinutes} phút
**Trạng thái:** Hoạt động

Bot sẽ tự động kiểm tra số dư quỹ đối ứng quốc tế và gửi cảnh báo khi số dư < ${threshold} USDT\\.`
        : '❌ Có lỗi xảy ra khi đặt nhắc nhở quỹ đối ứng quốc tế!';

      await this.botCoreService.sendMessage(chatId, message);
    } catch (error) {
      this.logger.error('Error in handleMasterIntervalSelection:', error);
      await this.botCoreService.sendMessage(
        chatId,
        getMessage(BotMessages.ERROR_GENERAL),
      );
    }
  }

  /**
   * Xử lý credit input
   */
  async handleCreditInput(
    chatId: number,
    userId: number,
    input: string,
  ): Promise<void> {
    try {
      await this.cacheManager.del(`waiting_credit:${userId}`);

      const amount = parseFloat(input.trim());

      if (isNaN(amount) || amount < 0) {
        await this.botCoreService.sendMessage(
          chatId,
          '❌ Số tiền không hợp lệ\\. Vui lòng nhập số >= 0\\.',
        );
        return;
      }

      const result = await this.alixpayControllerService.updateCredit(
        userId,
        amount,
      );

      if (result.success) {
        await this.botCoreService.sendMessage(chatId, `✅ ${result.message}`);
      } else {
        await this.botCoreService.sendMessage(chatId, `❌ ${result.message}`);
      }
    } catch (error) {
      this.logger.error('Error in handleCreditInput:', error);
      await this.botCoreService.sendMessage(
        chatId,
        '❌ Có lỗi xảy ra khi cập nhật credit!',
      );
    }
  }

  /**
   * Xử lý debit input
   */
  async handleDebitInput(
    chatId: number,
    userId: number,
    input: string,
  ): Promise<void> {
    try {
      await this.cacheManager.del(`waiting_debit:${userId}`);

      const amount = parseFloat(input.trim());

      if (isNaN(amount) || amount < 0) {
        await this.botCoreService.sendMessage(
          chatId,
          '❌ Số tiền không hợp lệ\\. Vui lòng nhập số >= 0\\.',
        );
        return;
      }

      const result = await this.alixpayControllerService.updateDebit(
        userId,
        amount,
      );

      if (result.success) {
        await this.botCoreService.sendMessage(chatId, `✅ ${result.message}`);
      } else {
        await this.botCoreService.sendMessage(chatId, `❌ ${result.message}`);
      }
    } catch (error) {
      this.logger.error('Error in handleDebitInput:', error);
      await this.botCoreService.sendMessage(
        chatId,
        '❌ Có lỗi xảy ra khi cập nhật debit!',
      );
    }
  }

  /**
   * Xử lý deposit username input
   */
  async handleDepositUsernameInput(
    chatId: number,
    userId: number,
    username: string,
  ): Promise<void> {
    try {
      await this.cacheManager.del(`waiting_deposit_username:${userId}`);

      const trimmedUsername = username.trim();
      if (!trimmedUsername) {
        await this.botCoreService.sendMessage(
          chatId,
          '❌ Username không được để trống\\. Vui lòng nhập lại\\.',
        );
        return;
      }

      // Gửi message đang xử lý
      await this.botCoreService.sendMessage(
        chatId,
        '⏳ Đang tìm kiếm lịch sử nạp tiền\\.\\.\\.',
      );

      // Lấy API URL và token từ config - cần inject ConfigService
      // TODO: Inject ConfigService vào service này
      const adminApiUrl =
        process.env.ADMIN_API_URL ||
        'https://admin-g9rkljtqgfcc.vinachain.io/v1/api';
      const adminApiToken = process.env.ADMIN_API_TOKEN || '';

      if (!adminApiToken) {
        await this.botCoreService.sendMessage(
          chatId,
          '❌ Cấu hình ADMIN_API_TOKEN chưa được thiết lập\\. Vui lòng liên hệ admin\\.',
        );
        this.logger.error('ADMIN_API_TOKEN not configured');
        return;
      }

      // Gọi API
      const url = `${adminApiUrl}/admin/cards/management/users/deposits?keyword=${encodeURIComponent(trimmedUsername)}&limit=100&offset=0`;

      let response: Response;
      try {
        response = await fetch(url, {
          method: 'GET',
          headers: {
            Accept: 'application/json, text/plain, */*',
            Authorization: `Bearer ${adminApiToken}`,
            'Cache-Control': 'no-cache',
            'Content-Type': 'application/json',
          },
        });
      } catch (fetchError) {
        const errorMsg = `Lỗi kết nối API: ${(fetchError as Error).message}`;
        this.logger.error(errorMsg);
        await this.botCoreService.sendMessage(chatId, `❌ ${errorMsg}`);
        return;
      }

      if (!response.ok) {
        const errorMsg = `API trả về lỗi: ${response.status} ${response.statusText}`;
        this.logger.error(errorMsg);
        await this.botCoreService.sendMessage(chatId, `❌ ${errorMsg}`);
        return;
      }

      const data = await response.json();

      if (!data.success || !data.data) {
        await this.botCoreService.sendMessage(
          chatId,
          `❌ Không tìm thấy dữ liệu hoặc API trả về lỗi\\.`,
        );
        return;
      }

      const deposits = data.data.rows || [];
      const total = data.data.total || 0;

      if (deposits.length === 0) {
        await this.botCoreService.sendMessage(
          chatId,
          `📭 Không tìm thấy lịch sử giao dịch cho user: *${escapeMarkdownV2(trimmedUsername)}*\\.`,
        );
        return;
      }

      // Phân loại giao dịch: nạp và rút từ quỹ tương trợ
      // Nạp tiền: transaction ID là blockchain transaction (bắt đầu với 0x và có độ dài hợp lệ)
      // Rút từ quỹ tương trợ: các transaction còn lại
      const isBlockchainTransaction = (
        transactionId: string | null | undefined,
      ): boolean => {
        if (!transactionId) return false;
        // Blockchain transaction hash thường bắt đầu với 0x và có 66 ký tự (0x + 64 hex)
        // Hoặc có thể là các format khác nhưng đều bắt đầu với 0x
        return transactionId.startsWith('0x') && transactionId.length >= 66;
      };

      const depositsList = deposits.filter((d: any) =>
        isBlockchainTransaction(d.transactionId),
      );
      const withdrawalsList = deposits.filter(
        (d: any) => !isBlockchainTransaction(d.transactionId),
      );

      // Sắp xếp theo thời gian (mới nhất trước)
      depositsList.sort(
        (a: any, b: any) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
      );
      withdrawalsList.sort(
        (a: any, b: any) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
      );

      // Lấy giao dịch nạp tiền gần nhất theo từng currency
      const depositsByCurrency = new Map<string, any[]>();
      depositsList.forEach((deposit: any) => {
        const currency = deposit.currency?.toLowerCase() || 'unknown';
        if (!depositsByCurrency.has(currency)) {
          depositsByCurrency.set(currency, []);
        }
        depositsByCurrency.get(currency)!.push(deposit);
      });

      // Lấy giao dịch gần nhất của mỗi currency
      const latestDepositsByCurrency: Array<{
        currency: string;
        deposit: any;
        totalCount: number;
      }> = [];
      depositsByCurrency.forEach((deposits, currency) => {
        latestDepositsByCurrency.push({
          currency,
          deposit: deposits[0], // Giao dịch mới nhất (đã sort)
          totalCount: deposits.length,
        });
      });

      // Lấy 1 giao dịch rút gần nhất
      const latestWithdrawal =
        withdrawalsList.length > 0 ? withdrawalsList[0] : null;

      // Lưu dữ liệu vào cache để phân trang
      const cacheKey = `deposit_data:${trimmedUsername}`;
      await this.cacheManager.set(
        cacheKey,
        {
          depositsByCurrency: Object.fromEntries(depositsByCurrency),
          withdrawalsList,
          username: trimmedUsername,
        },
        10 * 60 * 1000, // 10 minutes
      );

      // Format message
      let message = `💰 *Lịch Sử Giao Dịch*\n\n`;
      message += `👤 *User:* ${escapeMarkdownV2(trimmedUsername)}\n`;
      message += `📊 *Tổng số giao dịch:* ${escapeMarkdownV2(String(total))}\n`;
      message += `💵 *Nạp tiền:* ${escapeMarkdownV2(String(depositsList.length))} giao dịch\n`;
      message += `🏦 *Rút từ quỹ tương trợ:* ${escapeMarkdownV2(String(withdrawalsList.length))} giao dịch\n\n`;
      message += `━━━━━━━━━━━━━━━━━━━━\n\n`;

      // Hiển thị giao dịch nạp tiền gần nhất theo từng currency
      if (latestDepositsByCurrency.length > 0) {
        message += `💵 *NẠP TIỀN*\n\n`;
        latestDepositsByCurrency.forEach((item, index) => {
          const deposit = item.deposit;
          const date = new Date(deposit.createdAt).toLocaleString('vi-VN', {
            timeZone: 'Asia/Ho_Chi_Minh',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
          });

          message += `*Nạp ${index + 1} \\(${item.currency.toUpperCase()}\\):*\n`;
          message += `📅 *Thời gian:* ${escapeMarkdownV2(date)}\n`;
          message += `💵 *Số tiền:* ${escapeMarkdownV2(String(deposit.amount))} ${escapeMarkdownV2(deposit.currency.toUpperCase())}\n`;
          message += `🌐 *Network:* ${escapeMarkdownV2(deposit.fromNetwork.toUpperCase())}\n`;
          message += `✅ *Trạng thái:* ${escapeMarkdownV2(deposit.status)}\n`;
          if (deposit.transactionId) {
            message += `🆔 *Transaction ID:* \`${deposit.transactionId}\`\n`;
          }
          if (deposit.email) {
            message += `📧 *Email:* ${escapeMarkdownV2(deposit.email)}\n`;
          }
          message += `\n`;
        });
        message += `━━━━━━━━━━━━━━━━━━━━\n\n`;
      }

      // Hiển thị 1 giao dịch rút từ quỹ tương trợ gần nhất
      if (latestWithdrawal) {
        message += `🏦 *RÚT TỪ QUỸ TƯƠNG TRỢ*\n\n`;
        const date = new Date(latestWithdrawal.createdAt).toLocaleString(
          'vi-VN',
          {
            timeZone: 'Asia/Ho_Chi_Minh',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
          },
        );

        message += `*Rút gần nhất:*\n`;
        message += `📅 *Thời gian:* ${escapeMarkdownV2(date)}\n`;
        message += `💵 *Số tiền:* ${escapeMarkdownV2(String(latestWithdrawal.amount))} ${escapeMarkdownV2(latestWithdrawal.currency.toUpperCase())}\n`;
        message += `🌐 *Network:* ${escapeMarkdownV2(latestWithdrawal.fromNetwork.toUpperCase())}\n`;
        message += `✅ *Trạng thái:* ${escapeMarkdownV2(latestWithdrawal.status)}\n`;
        if (latestWithdrawal.transactionId) {
          message += `🆔 *Transaction ID:* \`${latestWithdrawal.transactionId}\`\n`;
        }
        if (latestWithdrawal.email) {
          message += `📧 *Email:* ${escapeMarkdownV2(latestWithdrawal.email)}\n`;
        }
        message += `\n`;
      }

      // Tạo keyboard với nút "Xem thêm" cho mỗi currency có nhiều hơn 1 giao dịch
      // Format: deposit_more_<encoded_username>|<currency>|<page>
      const keyboardButtons: any[] = [];
      latestDepositsByCurrency.forEach((item) => {
        if (item.totalCount > 1) {
          keyboardButtons.push({
            text: `📄 Xem thêm ${item.currency.toUpperCase()} (${item.totalCount})`,
            callback_data: `deposit_more_${encodeURIComponent(trimmedUsername)}|${item.currency}|0`,
          });
        }
      });

      // Thêm nút xem thêm cho rút từ quỹ tương trợ nếu có nhiều hơn 1 giao dịch
      if (withdrawalsList.length > 1) {
        keyboardButtons.push({
          text: `📄 Xem thêm Rút quỹ (${withdrawalsList.length})`,
          callback_data: `deposit_more_${encodeURIComponent(trimmedUsername)}|withdrawal|0`,
        });
      }

      // Gửi message với keyboard nếu có nút
      if (keyboardButtons.length > 0) {
        const keyboard = {
          inline_keyboard: keyboardButtons.map((btn) => [btn]),
        };
        await this.botCoreService.sendMessageWithKeyboard(
          chatId,
          message,
          keyboard,
        );
      } else {
        // Gửi message (Telegram có giới hạn 4096 ký tự, nên có thể cần chia nhỏ)
        if (message.length > 4000) {
          const chunks = message.match(/[\s\S]{1,4000}/g) || [];
          for (const chunk of chunks) {
            await this.botCoreService.sendMessage(chatId, chunk);
          }
        } else {
          await this.botCoreService.sendMessage(chatId, message);
        }
      }
    } catch (error) {
      this.logger.error('Error in handleDepositUsernameInput:', error);
      await this.botCoreService.sendMessage(
        chatId,
        '❌ Có lỗi xảy ra khi xem lịch sử nạp tiền!',
      );
    }
  }

  /**
   * Xử lý xem thêm giao dịch theo currency và page
   */
  async handleDepositMore(
    chatId: number,
    userId: number,
    username: string,
    currency: string,
    page: number,
  ): Promise<void> {
    try {
      const cacheKey = `deposit_data:${username}`;
      const cachedData = await this.cacheManager.get<any>(cacheKey);

      if (!cachedData) {
        await this.botCoreService.sendMessage(
          chatId,
          '❌ Dữ liệu đã hết hạn\\. Vui lòng nhập lại username\\.',
        );
        return;
      }

      const ITEMS_PER_PAGE = 5;
      const startIndex = page * ITEMS_PER_PAGE;
      const endIndex = startIndex + ITEMS_PER_PAGE;

      let transactions: any[] = [];
      let totalCount = 0;
      let title = '';

      if (currency === 'withdrawal') {
        // Xem thêm rút từ quỹ tương trợ
        transactions = cachedData.withdrawalsList.slice(startIndex, endIndex);
        totalCount = cachedData.withdrawalsList.length;
        title = '🏦 *RÚT TỪ QUỸ TƯƠNG TRỢ*';
      } else {
        // Xem thêm nạp tiền theo currency
        const deposits =
          cachedData.depositsByCurrency[currency.toLowerCase()] || [];
        transactions = deposits.slice(startIndex, endIndex);
        totalCount = deposits.length;
        title = `💵 *NẠP TIỀN \\(${currency.toUpperCase()}\\)*`;
      }

      if (transactions.length === 0) {
        await this.botCoreService.sendMessage(
          chatId,
          '❌ Không còn giao dịch nào để hiển thị\\.',
        );
        return;
      }

      // Format message
      let message = `${title}\n\n`;
      message += `👤 *User:* ${escapeMarkdownV2(username)}\n`;
      message += `📊 *Trang ${escapeMarkdownV2(String(page + 1))} / ${escapeMarkdownV2(String(Math.ceil(totalCount / ITEMS_PER_PAGE)))}*\n\n`;
      message += `━━━━━━━━━━━━━━━━━━━━\n\n`;

      transactions.forEach((transaction: any, index: number) => {
        const date = new Date(transaction.createdAt).toLocaleString('vi-VN', {
          timeZone: 'Asia/Ho_Chi_Minh',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
        });

        const transactionNumber = startIndex + index + 1;
        message += `*${currency === 'withdrawal' ? 'Rút' : 'Nạp'} ${transactionNumber}:*\n`;
        message += `📅 *Thời gian:* ${escapeMarkdownV2(date)}\n`;
        message += `💵 *Số tiền:* ${escapeMarkdownV2(String(transaction.amount))} ${escapeMarkdownV2(transaction.currency.toUpperCase())}\n`;
        message += `🌐 *Network:* ${escapeMarkdownV2(transaction.fromNetwork.toUpperCase())}\n`;
        message += `✅ *Trạng thái:* ${escapeMarkdownV2(transaction.status)}\n`;
        if (transaction.transactionId) {
          message += `🆔 *Transaction ID:* \`${transaction.transactionId}\`\n`;
        }
        if (transaction.email) {
          message += `📧 *Email:* ${escapeMarkdownV2(transaction.email)}\n`;
        }
        message += `\n`;
      });

      // Tạo keyboard phân trang
      const keyboardButtons: any[] = [];
      const totalPages = Math.ceil(totalCount / ITEMS_PER_PAGE);

      if (page > 0) {
        keyboardButtons.push({
          text: '◀️ Trước',
          callback_data: `deposit_more_${encodeURIComponent(username)}|${currency}|${page - 1}`,
        });
      }

      if (page < totalPages - 1) {
        keyboardButtons.push({
          text: 'Sau ▶️',
          callback_data: `deposit_more_${encodeURIComponent(username)}|${currency}|${page + 1}`,
        });
      }

      const keyboard =
        keyboardButtons.length > 0
          ? { inline_keyboard: [keyboardButtons] }
          : undefined;

      if (keyboard) {
        await this.botCoreService.sendMessageWithKeyboard(
          chatId,
          message,
          keyboard,
        );
      } else {
        await this.botCoreService.sendMessage(chatId, message);
      }
    } catch (error) {
      this.logger.error('Error in handleDepositMore:', error);
      await this.botCoreService.sendMessage(
        chatId,
        '❌ Có lỗi xảy ra khi xem thêm giao dịch!',
      );
    }
  }
}
