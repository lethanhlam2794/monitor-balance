// Import các thư viện cần thiết
import { Injectable, Logger, Inject, forwardRef } from '@nestjs/common';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import type { Cache } from 'cache-manager';
import TelegramBot from 'node-telegram-bot-api';

// Import services
import { AuthService } from '../../auth/auth.service';
import { BuyCardControllerService } from '../../balance-bsc/controllers/buy-card.controller';
import { PartnerControllerService } from '../../balance-bsc/controllers/partner.controller';
import { AlixpayControllerService } from '../../alixpay/controllers/alixpay.controller';
import { MasterFundMonitoringService } from '../../cron/services/master-fund-monitoring.service';
import { MessageBuilder } from '@shared/message_builder';
import { KeyboardBuilder } from '@shared/keyboard-builder';
import { getMessage, BotMessages } from '@shared/enums/bot-messages.enum';
import { BotCoreService } from './bot-core.service';
import { BotCommandsService } from './bot-commands.service';
import { BotHelpersService } from './bot-helpers.service';
import { BotMessagesService } from './bot-messages.service';
import { BotPartnerService } from './bot-partner.service';
import { BotTransfiService } from './bot-transfi.service';

// Constants
const CACHE_TIMEOUT = 5 * 60 * 1000; // 5 minutes

/**
 * Service xử lý các callback query từ inline keyboard
 */
@Injectable()
export class BotCallbacksService {
  private readonly logger = new Logger(BotCallbacksService.name);

  constructor(
    private authService: AuthService,
    private buyCardControllerService: BuyCardControllerService,
    private partnerControllerService: PartnerControllerService,
    private alixpayControllerService: AlixpayControllerService,
    @Inject(forwardRef(() => MasterFundMonitoringService))
    private masterFundMonitoringService: MasterFundMonitoringService,
    @Inject(CACHE_MANAGER) private cacheManager: Cache,
    private botCoreService: BotCoreService,
    private botCommandsService: BotCommandsService,
    private botHelpersService: BotHelpersService,
    private botMessagesService: BotMessagesService,
    private botPartnerService: BotPartnerService,
    private botTransfiService: BotTransfiService,
  ) {}

  /**
   * Xử lý callback query từ inline keyboard
   */
  async handleCallbackQuery(
    callbackQuery: TelegramBot.CallbackQuery,
  ): Promise<void> {
    try {
      const chatId = callbackQuery.message?.chat.id;
      const data = callbackQuery.data;
      const userId = callbackQuery.from.id;

      if (!chatId) return;

      const bot = this.botCoreService.getBot();

      // Xử lý các callback data khác nhau
      switch (data) {
        case 'help':
          await this.botCommandsService.handleHelpCommand(chatId, userId);
          break;
        case 'profile':
          await this.botCommandsService.handleProfileCommand(chatId, userId);
          break;
        case 'threshold_200':
          await this.botMessagesService.handleThresholdSelection(
            chatId,
            userId,
            200,
          );
          break;
        case 'threshold_500':
          await this.botMessagesService.handleThresholdSelection(
            chatId,
            userId,
            500,
          );
          break;
        case 'threshold_1000':
          await this.botMessagesService.handleThresholdSelection(
            chatId,
            userId,
            1000,
          );
          break;
        case 'threshold_custom':
          await this.botMessagesService.handleCustomThresholdRequest(
            chatId,
            userId,
          );
          break;
        case 'threshold_cancel':
          await bot.answerCallbackQuery(callbackQuery.id, {
            text: 'Đã ngưng cài đặt thông báo',
            show_alert: false,
          });
          await this.botCommandsService.handleHelpCommand(chatId, userId);
          break;
        case 'master_threshold_500':
          await this.botMessagesService.handleMasterThresholdSelection(
            chatId,
            userId,
            500,
          );
          break;
        case 'master_threshold_1000':
          await this.botMessagesService.handleMasterThresholdSelection(
            chatId,
            userId,
            1000,
          );
          break;
        case 'master_threshold_1500':
          await this.botMessagesService.handleMasterThresholdSelection(
            chatId,
            userId,
            1500,
          );
          break;
        case 'master_threshold_custom':
          await this.botMessagesService.handleMasterCustomThresholdRequest(
            chatId,
            userId,
          );
          break;
        case 'master_threshold_cancel':
          await bot.answerCallbackQuery(callbackQuery.id, {
            text: 'Đã ngưng cài đặt thông báo',
            show_alert: false,
          });
          await this.botCommandsService.handleHelpCommand(chatId, userId);
          break;
        case 'monitor_partner_buycard':
          await this.botPartnerService.handlePartnerSelection(
            chatId,
            userId,
            'buycard',
          );
          break;
        case 'monitor_partner_vinachain':
          await this.botPartnerService.handlePartnerSelection(
            chatId,
            userId,
            'vinachain',
          );
          break;
        case 'monitor_partner_list':
          await this.botPartnerService.handlePartnerListSelection(
            chatId,
            userId,
          );
          break;
        case 'monitor_cancel':
          await bot.answerCallbackQuery(callbackQuery.id, {
            text: 'Đã hủy cài đặt thông báo',
            show_alert: false,
          });
          await this.botCommandsService.handleHelpCommand(chatId, userId);
          break;
        case 'transfi_view_balance':
          await bot.answerCallbackQuery(callbackQuery.id, {
            text: 'Bạn bình tĩnh. Tôi sẽ quay lại ngay...',
            show_alert: false,
          });
          await this.botTransfiService.handleTransfiViewBalance(chatId, userId);
          break;
        case 'transfi_back_to_menu':
          await bot.answerCallbackQuery(callbackQuery.id);
          this.logger.warn(
            `User ${userId} (${chatId}) clicked "Quay lại" button in Transfi menu`,
          );
          await this.botCommandsService.handleTransfiHoldstationCommand(
            chatId,
            userId,
          );
          break;
        case 'transfi_topup':
          await bot.answerCallbackQuery(callbackQuery.id, {
            text: 'Bạn bình tĩnh. Tôi sẽ quay lại ngay...',
            show_alert: false,
          });
          await this.botTransfiService.handleTransfiTopup(chatId, userId);
          break;
        case 'master_interval_10':
          await this.botMessagesService.handleMasterIntervalSelection(
            chatId,
            userId,
            10,
          );
          break;
        case 'master_interval_15':
          await this.botMessagesService.handleMasterIntervalSelection(
            chatId,
            userId,
            15,
          );
          break;
        case 'master_interval_30':
          await this.botMessagesService.handleMasterIntervalSelection(
            chatId,
            userId,
            30,
          );
          break;
        default:
          // Xử lý callback cho quỹ đối ứng quốc tế wallet selection
          if (data?.startsWith('master_wallet_')) {
            await this.handleMasterFundWalletCallback(
              chatId,
              userId,
              data,
              callbackQuery.id,
            );
          }
          // Xử lý callback cho partner selection
          else if (data?.startsWith('view_partner_')) {
            const partnerName = data.replace('view_partner_', '');
            await this.handleViewPartnerCallback(
              chatId,
              userId,
              partnerName,
              callbackQuery.id,
            );
          } else if (data?.startsWith('monitor_partner_')) {
            const partnerName = data.replace('monitor_partner_', '');
            await this.botPartnerService.handlePartnerSelection(
              chatId,
              userId,
              partnerName,
            );
          } else if (data?.startsWith('transfi_symbol_')) {
            const symbol = data.replace('transfi_symbol_', '');
            await this.botTransfiService.handleTransfiSymbolSelection(
              chatId,
              userId,
              symbol,
            );
          } else if (data?.startsWith('transfi_network_')) {
            const parts = data.replace('transfi_network_', '').split('_');
            const symbol = parts[0];
            const network = parts.slice(1).join('_');
            await this.botTransfiService.handleTransfiNetworkSelection(
              chatId,
              userId,
              symbol,
              network,
            );
          } else if (data?.startsWith('transfi_amount_')) {
            await bot.answerCallbackQuery(callbackQuery.id);
            if (data.startsWith('transfi_amount_custom_')) {
              const cryptoTicker = data.replace('transfi_amount_custom_', '');
              await this.botTransfiService.handleTransfiCustomAmount(
                chatId,
                userId,
                cryptoTicker,
              );
            } else {
              const withoutPrefix = data.replace('transfi_amount_', '');
              const lastUnderscoreIndex = withoutPrefix.lastIndexOf('_');

              if (lastUnderscoreIndex === -1) {
                this.logger.error(`Invalid transfi_amount callback: ${data}`);
                return;
              }

              const cryptoTicker = withoutPrefix.substring(
                0,
                lastUnderscoreIndex,
              );
              const amountStr = withoutPrefix.substring(
                lastUnderscoreIndex + 1,
              );
              const amount = parseFloat(amountStr);

              if (isNaN(amount) || amount <= 0) {
                this.logger.error(`Invalid amount in callback: ${amountStr}`);
                return;
              }

              await this.botTransfiService.handleTransfiAmountSelection(
                chatId,
                userId,
                cryptoTicker,
                amount,
              );
            }
          } else if (data?.startsWith('deposit_more_')) {
            // Format: deposit_more_<encoded_username>|<currency>|<page>
            await bot.answerCallbackQuery(callbackQuery.id, {
              text: 'Đang tải thêm giao dịch...',
              show_alert: false,
            });
            const withoutPrefix = data.replace('deposit_more_', '');
            const parts = withoutPrefix.split('|');

            if (parts.length === 3) {
              const encodedUsername = parts[0];
              const currency = parts[1];
              const pageStr = parts[2];
              const page = parseInt(pageStr, 10);
              const username = decodeURIComponent(encodedUsername);

              if (!isNaN(page) && username && currency) {
                await this.botMessagesService.handleDepositMore(
                  chatId,
                  userId,
                  username,
                  currency,
                  page,
                );
              } else {
                this.logger.error(
                  `Invalid deposit_more callback: ${data}, parsed: page=${page}, currency=${currency}, username=${username}`,
                );
                await bot.answerCallbackQuery(callbackQuery.id, {
                  text: 'Lỗi: Dữ liệu không hợp lệ',
                  show_alert: true,
                });
              }
            } else {
              this.logger.error(
                `Invalid deposit_more callback format: ${data}, parts.length=${parts.length}`,
              );
              await bot.answerCallbackQuery(callbackQuery.id, {
                text: 'Lỗi: Định dạng không hợp lệ',
                show_alert: true,
              });
            }
          } else {
            await bot.answerCallbackQuery(callbackQuery.id, {
              text: getMessage(BotMessages.CALLBACK_FEATURE_DEVELOPING),
              show_alert: true,
            });
          }
      }

      // Xác nhận đã xử lý callback
      await bot.answerCallbackQuery(callbackQuery.id);
    } catch (error) {
      this.logger.error('Error handling callback query:', error);
    }
  }

  /**
   * Xử lý callback khi bấm vào các nút network trong quỹ đối ứng quốc tế
   */
  private async handleMasterFundWalletCallback(
    chatId: number,
    userId: number,
    callbackData: string,
    callbackQueryId: string,
  ): Promise<void> {
    try {
      const network = callbackData.replace('master_wallet_', '');
      const bot = this.botCoreService.getBot();

      if (!network) {
        await bot.answerCallbackQuery(callbackQueryId, {
          text: 'Lỗi: Không thể lấy thông tin network',
          show_alert: false,
        });
        return;
      }

      let address: string | null = null;
      let displayName: string;

      if (network === 'PARTNER') {
        address = this.alixpayControllerService.getPartnerWalletAddress();
        displayName = 'Partner Deposit Wallet';
      } else {
        const result =
          await this.alixpayControllerService.getWalletAddressByNetwork(
            network,
          );

        if (!result.success || !result.address) {
          await bot.answerCallbackQuery(callbackQueryId, {
            text: `Không tìm thấy địa chỉ ví cho ${network}`,
            show_alert: false,
          });
          return;
        }

        address = result.address;
        displayName = network;
      }

      if (!address) {
        await bot.answerCallbackQuery(callbackQueryId, {
          text: 'Lỗi: Không tìm thấy địa chỉ ví',
          show_alert: false,
        });
        return;
      }

      const message = MessageBuilder.buildMasterFundWalletMessage(
        displayName,
        address,
      );

      const keyboard =
        KeyboardBuilder.buildCopyMultipleWalletsKeyboard(address);

      await this.botCoreService.sendMessageWithKeyboard(
        chatId,
        message,
        keyboard,
      );
    } catch (error) {
      this.logger.error('Error in handleMasterFundWalletCallback:', error);
      const bot = this.botCoreService.getBot();
      await bot.answerCallbackQuery(callbackQueryId, {
        text: 'Lỗi khi xử lý yêu cầu',
        show_alert: false,
      });
    }
  }

  /**
   * Xử lý callback khi user chọn partner để xem balance
   */
  private async handleViewPartnerCallback(
    chatId: number,
    userId: number,
    partnerName: string,
    callbackQueryId: string,
  ): Promise<void> {
    try {
      const user = await this.authService.findByTelegramId(userId);
      const userRole = user?.role;
      const bot = this.botCoreService.getBot();

      const result =
        await this.buyCardControllerService.handleViewBuyCardForPartner(
          partnerName,
          userRole,
        );

      if (result.success) {
        await bot.answerCallbackQuery(callbackQueryId, {
          text: 'Đã tải thông tin balance',
          show_alert: false,
        });

        this.logger.log(
          `Partner callback keyboard: ${JSON.stringify(result.keyboard)}`,
        );
        await this.botCoreService.sendMessageWithKeyboard(
          chatId,
          result.message,
          result.keyboard,
        );
      } else {
        await bot.answerCallbackQuery(callbackQueryId, {
          text: result.message,
          show_alert: true,
        });
      }
    } catch (error) {
      this.logger.error('Error in handleViewPartnerCallback:', error);
      const bot = this.botCoreService.getBot();
      await bot.answerCallbackQuery(callbackQueryId, {
        text: 'Có lỗi xảy ra khi xem balance',
        show_alert: true,
      });
    }
  }
}
