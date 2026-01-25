// Import các thư viện cần thiết
import { Injectable, Logger, Inject } from '@nestjs/common';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import type { Cache } from 'cache-manager';

// Import services
import { PartnerControllerService } from '../../balance-bsc/controllers/partner.controller';
import { getMessage, BotMessages } from '@shared/enums/bot-messages.enum';
import { BotCoreService } from './bot-core.service';
import { BotHelpersService } from './bot-helpers.service';

// Constants
const CACHE_TIMEOUT = 5 * 60 * 1000; // 5 minutes

/**
 * Service xử lý các thao tác liên quan đến partner
 */
@Injectable()
export class BotPartnerService {
  private readonly logger = new Logger(BotPartnerService.name);

  constructor(
    private partnerControllerService: PartnerControllerService,
    @Inject(CACHE_MANAGER) private cacheManager: Cache,
    private botCoreService: BotCoreService,
    private botHelpersService: BotHelpersService,
  ) {}

  /**
   * Handle partner selection for monitoring
   */
  async handlePartnerSelection(
    chatId: number,
    userId: number,
    partnerName: string,
  ): Promise<void> {
    try {
      const partner =
        await this.partnerControllerService.getPartnerByName(partnerName);

      if (!partner) {
        await this.botCoreService.sendMessage(
          chatId,
          '❌ Không tìm thấy partner. Vui lòng thử lại.',
        );
        return;
      }

      const displayName = partner.displayName;
      const escapedDisplayName = displayName.replace(
        /[_*[\]()~`>#+=|{}.!-]/g,
        '\\$&',
      );

      const message = `🔔 *Đặt thông báo cho ${escapedDisplayName}*

Chọn ngưỡng cảnh báo:

Bot sẽ gửi thông báo khi số dư ${escapedDisplayName} xuống dưới ngưỡng đã chọn\\.`;

      await this.botCoreService.sendMessageWithKeyboard(
        chatId,
        message,
        this.botHelpersService.createBuyCardThresholdKeyboard(),
      );
      await this.cacheManager.set(
        `selected_partner:${userId}`,
        partner.name,
        CACHE_TIMEOUT,
      );
    } catch (error) {
      this.logger.error('Error in handlePartnerSelection:', error);
      await this.botCoreService.sendMessage(
        chatId,
        getMessage(BotMessages.ERROR_GENERAL),
      );
    }
  }

  /**
   * Handle partner list selection
   */
  async handlePartnerListSelection(
    chatId: number,
    userId: number,
  ): Promise<void> {
    try {
      const partners = await this.partnerControllerService.getAllPartners();

      if (!partners || partners.length === 0) {
        await this.botCoreService.sendMessage(
          chatId,
          '❌ Không tìm thấy partner nào. Vui lòng thử lại sau.',
        );
        return;
      }

      const message = `📋 *Chọn Partner để Monitor*

Chọn partner từ danh sách bên dưới:`;

      const keyboard = this.botHelpersService.createPartnerListKeyboard(partners);
      await this.botCoreService.sendMessageWithKeyboard(chatId, message, keyboard);
    } catch (error) {
      this.logger.error('Error in handlePartnerListSelection:', error);
      await this.botCoreService.sendMessage(
        chatId,
        getMessage(BotMessages.ERROR_GENERAL),
      );
    }
  }

  /**
   * Xử lý từng bước tạo partner
   */
  async handlePartnerCreationStep(
    chatId: number,
    userId: number,
    input: string,
    partnerData: any,
  ): Promise<void> {
    try {
      const { step, name, displayName } = partnerData;

      switch (step) {
        case 'name':
          if (!/^[a-zA-Z0-9_]+$/.test(input)) {
            await this.botCoreService.sendMessage(
              chatId,
              '❌ **Tên ID không hợp lệ!**\n\n' +
                'Tên ID chỉ được chứa chữ cái, số và dấu gạch dưới.\n' +
                '**Ví dụ:** `partner_a`, `vinachain_v2`\n\n' +
                'Vui lòng nhập lại:',
            );
            return;
          }

          const existingPartner =
            await this.partnerControllerService.getPartnerByName(input);
          if (existingPartner) {
            await this.botCoreService.sendMessage(
              chatId,
              `❌ **Tên ID "${input}" đã tồn tại!**\n\n` +
                'Vui lòng chọn tên ID khác:',
            );
            return;
          }

          await this.cacheManager.set(
            `adding_partner:${userId}`,
            { step: 'displayName', name: input },
            CACHE_TIMEOUT,
          );

          await this.botCoreService.sendMessage(
            chatId,
            '✅ **Bước 1 hoàn thành\\!**\n\n' +
              `**Tên ID:** \`${input}\`\n\n` +
              '**Bước 2/3: Nhập tên hiển thị**\n\n' +
              'Vui lòng nhập tên hiển thị cho partner \\(có thể có khoảng trắng và ký tự đặc biệt\\)\n\n' +
              '**Ví dụ:** `Partner A`, `Vinachain V2`, `New Partner`\n\n' +
              '💡 Tên này sẽ hiển thị cho user khi chọn partner\\.',
          );
          break;

        case 'displayName':
          if (input.trim().length < 2) {
            await this.botCoreService.sendMessage(
              chatId,
              '❌ **Tên hiển thị quá ngắn!**\n\n' +
                'Tên hiển thị phải có ít nhất 2 ký tự.\n\n' +
                'Vui lòng nhập lại:',
            );
            return;
          }

          await this.cacheManager.set(
            `adding_partner:${userId}`,
            { step: 'walletAddress', name, displayName: input.trim() },
            CACHE_TIMEOUT,
          );

          await this.botCoreService.sendMessage(
            chatId,
            '✅ **Bước 2 hoàn thành\\!**\n\n' +
              `**Tên ID:** \`${name}\`\n` +
              `**Tên hiển thị:** ${displayName}\n\n` +
              '**Bước 3/3: Nhập địa chỉ ví**\n\n' +
              'Vui lòng nhập địa chỉ ví blockchain \\(bắt đầu với 0x\\)\n\n' +
              '**Ví dụ:** `0x1234567890abcdef1234567890abcdef12345678`\n\n' +
              '💡 Địa chỉ này sẽ được dùng để kiểm tra balance\\.',
          );
          break;

        case 'walletAddress':
          if (!/^0x[a-fA-F0-9]{40}$/.test(input)) {
            await this.botCoreService.sendMessage(
              chatId,
              '❌ **Địa chỉ ví không hợp lệ!**\n\n' +
                'Địa chỉ ví phải bắt đầu với 0x và có 40 ký tự hex.\n' +
                '**Ví dụ:** `0x1234567890abcdef1234567890abcdef12345678`\n\n' +
                'Vui lòng nhập lại:',
            );
            return;
          }

          const result = await this.partnerControllerService.createPartner({
            name,
            displayName,
            walletAddress: input,
          });

          await this.cacheManager.del(`adding_partner:${userId}`);

          if (result.success) {
            await this.botCoreService.sendMessage(
              chatId,
              '🎉 **Tạo partner thành công\\!**\n\n' +
                `**Tên ID:** \`${name}\`\n` +
                `**Tên hiển thị:** ${displayName}\n` +
                `**Địa chỉ ví:** \`${input}\`\n` +
                `**Token:** USDT \\(mặc định\\)\n` +
                `**Chain:** BSC \\(56\\)\n\n` +
                '✅ Partner đã được thêm vào hệ thống và sẵn sàng sử dụng\\!',
            );
          } else {
            await this.botCoreService.sendMessage(chatId, result.message);
          }
          break;

        default:
          await this.cacheManager.del(`adding_partner:${userId}`);
          await this.botCoreService.sendMessage(
            chatId,
            '❌ Có lỗi xảy ra trong quá trình tạo partner!',
          );
      }
    } catch (error) {
      this.logger.error('Error in handlePartnerCreationStep:', error);
      await this.cacheManager.del(`adding_partner:${userId}`);
      await this.botCoreService.sendMessage(
        chatId,
        '❌ Có lỗi xảy ra khi tạo partner!',
      );
    }
  }
}

