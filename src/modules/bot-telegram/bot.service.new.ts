// Import các thư viện cần thiết
import { Injectable, Logger, Inject, forwardRef } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import type { Cache } from 'cache-manager';
import TelegramBot from 'node-telegram-bot-api';

// Import services và models
import { AuthService } from '../auth/auth.service';
import { UserModel, UserDocument } from '../auth/auth.model';
import { BuyCardControllerService } from '../balance-bsc/controllers/buy-card.controller';
import { PartnerControllerService } from '../balance-bsc/controllers/partner.controller';
import { AlixpayControllerService } from '../alixpay/controllers/alixpay.controller';
import { TransfiHoldstationControllerService } from '../transfi-holdstation/controllers/transfi-holdstation.controller';
import { MasterFundMonitoringService } from '../cron/services/master-fund-monitoring.service';
import { BotCommands } from '@shared/enums/bot-commands.enum';
import {
  getMessage,
  BotMessages,
  getRegularMessageResponse,
} from '@shared/enums/bot-messages.enum';
import { DiscordWebhookService } from '@shared/services/discord-webhook.service';

// Import các service con
import { BotCoreService } from './services/bot-core.service';
import { BotCommandsService } from './services/bot-commands.service';
import { BotCallbacksService } from './services/bot-callbacks.service';
import { BotMessagesService } from './services/bot-messages.service';
import { BotTransfiService } from './services/bot-transfi.service';
import { BotPartnerService } from './services/bot-partner.service';
import { BotAdminService } from './services/bot-admin.service';
import { BotHelpersService } from './services/bot-helpers.service';

// Sử dụng type có sẵn từ node-telegram-bot-api
type TelegramMessage = TelegramBot.Message;

// Constants
const CACHE_TIMEOUT = 5 * 60 * 1000; // 5 minutes

/**
 * Service chính xử lý Telegram Bot
 * Quản lý commands, messages và tích hợp với hệ thống auth
 * Sử dụng các service con để tách biệt chức năng
 */
@Injectable()
export class BotService {
  private readonly logger = new Logger(BotService.name);

  constructor(
    private configService: ConfigService,
    private authService: AuthService,
    private buyCardControllerService: BuyCardControllerService,
    private partnerControllerService: PartnerControllerService,
    private alixpayControllerService: AlixpayControllerService,
    private transfiHoldstationControllerService: TransfiHoldstationControllerService,
    @Inject(forwardRef(() => MasterFundMonitoringService))
    private masterFundMonitoringService: MasterFundMonitoringService,
    @InjectModel(UserModel.name) private userModel: Model<UserDocument>,
    @Inject(CACHE_MANAGER) private cacheManager: Cache,
    private discordWebhookService: DiscordWebhookService,
    // Inject các service con
    private botCoreService: BotCoreService,
    private botCommandsService: BotCommandsService,
    private botCallbacksService: BotCallbacksService,
    private botMessagesService: BotMessagesService,
    private botTransfiService: BotTransfiService,
    private botPartnerService: BotPartnerService,
    private botAdminService: BotAdminService,
    private botHelpersService: BotHelpersService,
  ) {
    // Setup event handlers sau khi các service đã được inject
    this.botCoreService.setupEventHandlers(
      (msg) => this.handleMessage(msg),
      (callbackQuery) => this.handleCallbackQuery(callbackQuery),
    );
  }

  /**
   * Xử lý message - routing đến command hoặc regular message
   */
  private async handleMessage(msg: TelegramMessage): Promise<void> {
    const command = msg.text?.split(' ')[0].toLowerCase();
    const isCommand = command?.startsWith('/');

    if (isCommand) {
      await this.handleCommand(msg);
    } else {
      await this.handleRegularMessage(msg);
    }
  }

  /**
   * Xử lý command
   */
  private async handleCommand(msg: TelegramMessage): Promise<void> {
    const command = msg.text?.split(' ')[0].toLowerCase();
    const chatId = msg.chat.id;
    const userId = msg.from?.id;

    if (!userId) return;

    switch (command) {
      case BotCommands.START.toLowerCase():
        await this.botCommandsService.handleStartCommand(chatId, userId);
        break;

      case BotCommands.HELP.toLowerCase():
      case '/help':
        await this.botCommandsService.handleHelpCommand(chatId, userId);
        break;

      case BotCommands.PROFILE.toLowerCase():
        await this.botCommandsService.handleProfileCommand(chatId, userId);
        break;

      case BotCommands.ADMIN.toLowerCase():
        await this.botAdminService.handleAdminCommand(chatId, userId);
        break;

      case BotCommands.STATS.toLowerCase():
        await this.botCommandsService.handleStatsCommand(chatId, userId);
        break;

      case BotCommands.VIEW_BUYCARD.toLowerCase():
        await this.botCommandsService.handleViewBuyCardCommand(chatId, userId);
        break;

      case BotCommands.MONITOR_BUY_CARD.toLowerCase():
        await this.botCommandsService.handleMonitorBuyCardCommand(
          chatId,
          userId,
          msg.text,
        );
        break;

      case BotCommands.MASTERFUND_VINACHAIN.toLowerCase():
        await this.botCommandsService.handleAlixpayCommand(
          chatId,
          userId,
          msg.text,
        );
        break;

      case BotCommands.MASTERFUND_TRANSFI.toLowerCase():
        await this.botCommandsService.handleTransfiHoldstationCommand(
          chatId,
          userId,
        );
        break;

      case BotCommands.MONITOR_MASTER_FUND.toLowerCase():
        await this.botCommandsService.handleMonitorMasterFundCommand(
          chatId,
          userId,
          msg.text,
        );
        break;

      case BotCommands.OFF_MONITOR_BUY_CARD.toLowerCase():
        await this.botCommandsService.handleOffMonitorBuyCardCommand(
          chatId,
          userId,
        );
        break;

      case BotCommands.OFF_MONITOR_MASTER_FUND.toLowerCase():
        await this.botCommandsService.handleOffMonitorMasterFundCommand(
          chatId,
          userId,
        );
        break;

      case BotCommands.SPAM.toLowerCase():
        await this.botAdminService.handleSpamCommand(chatId, userId, msg.text);
        break;

      case BotCommands.PARTNERS.toLowerCase():
        await this.botAdminService.handlePartnersCommand(chatId, userId);
        break;

      case BotCommands.ADD_PARTNER.toLowerCase():
        await this.botAdminService.handleAddPartnerCommand(
          chatId,
          userId,
          msg.text,
        );
        break;

      case BotCommands.EDIT_PARTNER.toLowerCase():
        await this.botAdminService.handleEditPartnerCommand(
          chatId,
          userId,
          msg.text,
        );
        break;

      case BotCommands.DELETE_PARTNER.toLowerCase():
        await this.botAdminService.handleDeletePartnerCommand(
          chatId,
          userId,
          msg.text,
        );
        break;

      case BotCommands.CLEAR_CACHE.toLowerCase():
        await this.botAdminService.handleClearCacheCommand(
          chatId,
          userId,
          msg.text,
        );
        break;

      case BotCommands.API_STATUS.toLowerCase():
        await this.botAdminService.handleApiStatusCommand(chatId, userId);
        break;

      case BotCommands.SET_CREDIT.toLowerCase():
        await this.botAdminService.handleSetCreditCommand(chatId, userId);
        break;

      case BotCommands.SET_DEBIT.toLowerCase():
        await this.botAdminService.handleSetDebitCommand(chatId, userId);
        break;

      case BotCommands.RESET_CREDIT_DEBIT.toLowerCase():
        await this.botAdminService.handleResetCreditDebitCommand(
          chatId,
          userId,
        );
        break;

      case BotCommands.DEPOSIT.toLowerCase():
        await this.botAdminService.handleDepositCommand(chatId, userId);
        break;

      case '/transficreateprefund':
        await this.botTransfiService.handleTransfiCreatePrefundCommand(
          chatId,
          userId,
          msg.text,
        );
        break;

      default:
        await this.botCoreService.sendMessage(
          chatId,
          getMessage(BotMessages.ERROR_UNSUPPORTED_COMMAND),
        );
    }
  }

  /**
   * Xử lý message thường (không phải command)
   */
  private async handleRegularMessage(msg: TelegramMessage): Promise<void> {
    const userId = msg.from?.id;
    const text = msg.text || '';

    if (!userId) return;

    // Kiểm tra các state đang chờ input
    const isWaitingThreshold = await this.cacheManager.get<boolean>(
      `waiting_threshold:${userId}`,
    );
    const isWaitingMasterThreshold = await this.cacheManager.get<boolean>(
      `waiting_master_threshold:${userId}`,
    );
    const isWaitingCredit = await this.cacheManager.get<boolean>(
      `waiting_credit:${userId}`,
    );
    const isWaitingDebit = await this.cacheManager.get<boolean>(
      `waiting_debit:${userId}`,
    );
    const isWaitingDepositUsername = await this.cacheManager.get<boolean>(
      `waiting_deposit_username:${userId}`,
    );
    const isAddingPartner = await this.cacheManager.get<any>(
      `adding_partner:${userId}`,
    );
    const isWaitingTransfiCustomAmount = await this.cacheManager.get<{
      cryptoTicker: string;
    }>(`transfi_custom_amount:${userId}`);
    const isWaitingTransfiWallet = await this.cacheManager.get<{
      cryptoTicker: string;
      amount: number;
    }>(`transfi_wallet:${userId}`);

    if (isWaitingThreshold) {
      await this.botMessagesService.handleCustomThresholdInput(
        msg.chat.id,
        userId,
        text,
      );
      return;
    }

    if (isWaitingMasterThreshold) {
      await this.botMessagesService.handleMasterCustomThresholdInput(
        msg.chat.id,
        userId,
        text,
      );
      return;
    }

    if (isWaitingCredit) {
      await this.botMessagesService.handleCreditInput(
        msg.chat.id,
        userId,
        text,
      );
      return;
    }

    if (isWaitingDebit) {
      await this.botMessagesService.handleDebitInput(
        msg.chat.id,
        userId,
        text,
      );
      return;
    }

    if (isWaitingDepositUsername) {
      await this.botMessagesService.handleDepositUsernameInput(
        msg.chat.id,
        userId,
        text,
      );
      return;
    }

    if (isAddingPartner) {
      await this.botPartnerService.handlePartnerCreationStep(
        msg.chat.id,
        userId,
        text,
        isAddingPartner,
      );
      return;
    }

    if (isWaitingTransfiCustomAmount) {
      await this.botTransfiService.handleTransfiCustomAmountInput(
        msg.chat.id,
        userId,
        text,
        isWaitingTransfiCustomAmount.cryptoTicker,
      );
      return;
    }

    if (isWaitingTransfiWallet) {
      await this.botTransfiService.handleTransfiWalletInput(
        msg.chat.id,
        userId,
        text,
        isWaitingTransfiWallet.cryptoTicker,
        isWaitingTransfiWallet.amount,
      );
      return;
    }

    // Xử lý message thường
    const response = getRegularMessageResponse(text);
    await this.botCoreService.sendMessage(msg.chat.id, response);
  }

  /**
   * Xử lý callback query từ inline keyboard
   */
  private async handleCallbackQuery(
    callbackQuery: TelegramBot.CallbackQuery,
  ): Promise<void> {
    await this.botCallbacksService.handleCallbackQuery(callbackQuery);
  }

  /**
   * Lấy thông tin bot
   */
  async getBotInfo(): Promise<TelegramBot.User> {
    return await this.botCoreService.getBotInfo();
  }

  /**
   * Gửi message (delegate to botCoreService)
   */
  async sendMessage(
    chatId: number,
    text: string,
    options?: TelegramBot.SendMessageOptions,
  ): Promise<TelegramBot.Message> {
    return await this.botCoreService.sendMessage(chatId, text, options);
  }

  /**
   * Gửi message với keyboard (delegate to botCoreService)
   */
  async sendMessageWithKeyboard(
    chatId: number,
    text: string,
    keyboard?: TelegramBot.InlineKeyboardMarkup,
  ): Promise<void> {
    return await this.botCoreService.sendMessageWithKeyboard(
      chatId,
      text,
      keyboard,
    );
  }
}
