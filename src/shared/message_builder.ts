/**
 * Message Builder - Helper functions để tạo message động
 * Tách riêng khỏi static messages để tổ chức tốt hơn
 */

import {
  getMessage,
  BotMessages,
  getRegularMessageResponse,
} from './enums/bot-messages.enum';
import {
  COMMANDS_BY_ROLE,
  getCommandDescription,
  BotCommands,
} from './enums/bot-commands.enum';
import TelegramBot from 'node-telegram-bot-api';

/**
 * Escape ký tự đặc biệt cho MarkdownV2 (trừ backticks)
 */
export const escapeMarkdownV2 = (text: string): string => {
  return text.replace(/[_*[\]()~`>#+=|{}.!-]/g, '\\$&');
};

/**
 * Helper functions để tạo message động
 */
export const MessageBuilder = {
  /**
   * Tạo help message dựa trên role
   */
  buildHelpMessage: (
    roleDescription: string,
    hasAdvanced: boolean,
    hasAdmin: boolean,
    hasDev: boolean,
  ): string => {
    let message = getMessage(BotMessages.HELP_HEADER);
    // TODO: Add role description back
    // message += ` **Role của bạn:** ${roleDescription}\n\n`;

    // Commands cơ bản
    message += ` **Commands cơ bản:**\n`;
    COMMANDS_BY_ROLE.BASIC.forEach((command) => {
      message += `• ${command} - ${getCommandDescription(command)}\n`;
    });
    message += '\n';

    // Commands nâng cao
    if (hasAdvanced) {
      message += ` **Commands nâng cao:**\n`;
      COMMANDS_BY_ROLE.ADVANCED.forEach((command) => {
        message += `• ${command} - ${getCommandDescription(command)}\n`;
      });
      message += '\n';
    }

    // Commands Admin
    if (hasAdmin) {
      message += ` **Commands Admin:**\n`;
      COMMANDS_BY_ROLE.ADMIN.forEach((command) => {
        message += `• ${command} - ${getCommandDescription(command)}\n`;
      });
      message += '\n';
    }

    // Commands Dev
    if (hasDev) {
      message += ` **Commands Developer:**\n`;
      COMMANDS_BY_ROLE.DEV.forEach((command) => {
        message += `• ${command} - ${getCommandDescription(command)}\n`;
      });
      message += '\n';
    }

    // message += getMessage(BotMessages.HELP_FOOTER);
    return message;
  },

  /**
   * Tạo profile message
   */
  buildProfileMessage: (
    telegramId: number,
    firstName: string,
    lastName: string,
    username: string,
    languageCode: string,
    roleDescription: string,
    createdAt: Date,
    lastActiveAt: Date,
    isActive: boolean,
  ): string => {
    return `${getMessage(BotMessages.PROFILE_HEADER)}${getMessage(BotMessages.PROFILE_TELEGRAM_ID)}${telegramId}
${getMessage(BotMessages.PROFILE_NAME)}${firstName} ${lastName || ''}
${getMessage(BotMessages.PROFILE_USERNAME)}${username ? '@' + username : getMessage(BotMessages.PROFILE_NO_USERNAME)}
${getMessage(BotMessages.PROFILE_LANGUAGE)}${languageCode || getMessage(BotMessages.PROFILE_UNKNOWN_LANGUAGE)}
${getMessage(BotMessages.PROFILE_ROLE)}${roleDescription}
${getMessage(BotMessages.PROFILE_JOINED)}${createdAt.toLocaleDateString('vi-VN')}
${getMessage(BotMessages.PROFILE_LAST_ACTIVE)}${lastActiveAt.toLocaleString('vi-VN')}
${getMessage(BotMessages.PROFILE_STATUS)}${isActive ? getMessage(BotMessages.PROFILE_ACTIVE) : getMessage(BotMessages.PROFILE_INACTIVE)}`;
  },

  /**
   * Tạo stats message
   */
  buildStatsMessage: (
    total: number,
    activeToday: number,
    devCount: number,
    adminCount: number,
    advancedCount: number,
    userCount: number,
  ): string => {
    return `${getMessage(BotMessages.STATS_HEADER)}${getMessage(BotMessages.STATS_TOTAL_USERS)}${total}
${getMessage(BotMessages.STATS_ACTIVE_TODAY)}${activeToday}

${getMessage(BotMessages.STATS_ROLE_DISTRIBUTION)}
${getMessage(BotMessages.STATS_DEV_COUNT)}${devCount}
${getMessage(BotMessages.STATS_ADMIN_COUNT)}${adminCount}
${getMessage(BotMessages.STATS_ADVANCED_COUNT)}${advancedCount}
${getMessage(BotMessages.STATS_USER_COUNT)}${userCount}`;
  },

  /**
   * Tạo buy card message
   */
  buildBuyCardMessage: (
    walletAddress: string,
    symbol: string,
    balanceFormatted: string,
    chainId: number,
    partnerName?: string,
  ): string => {
    const header = escapeMarkdownV2(getMessage(BotMessages.BUY_CARD_HEADER));
    const wallet = escapeMarkdownV2(getMessage(BotMessages.BUY_CARD_WALLET));
    const token = escapeMarkdownV2(getMessage(BotMessages.BUY_CARD_TOKEN));
    const balance = escapeMarkdownV2(getMessage(BotMessages.BUY_CARD_BALANCE));
    const network = escapeMarkdownV2(getMessage(BotMessages.BUY_CARD_NETWORK));
    const lastUpdate = escapeMarkdownV2(
      getMessage(BotMessages.BUY_CARD_LAST_UPDATE),
    );

    const customHeader = partnerName
      ? `Thông tin Quỹ Mua Thẻ ${escapeMarkdownV2(partnerName)}\n\n`
      : header;

    return `${customHeader}${wallet}
🔴 \`${escapeMarkdownV2(walletAddress)}\`

${token}${escapeMarkdownV2(symbol)}
${balance}${escapeMarkdownV2(balanceFormatted)} ${escapeMarkdownV2(symbol)}
${network}${chainId}\\)

${lastUpdate}${escapeMarkdownV2(new Date().toLocaleString('vi-VN'))}`;
  },

  /**
   * Tạo inline keyboard cho copy wallet address (chung cho tất cả)
   */
  buildCopyWalletKeyboard: (
    walletAddress: string,
  ): TelegramBot.InlineKeyboardMarkup => {
    return {
      inline_keyboard: [
        [
          {
            text: '📋 sao chép địa chỉ ví',
            copy_text: { text: walletAddress },
          } as any,
        ],
      ],
    };
  },

  /**
   * Tạo inline keyboard cho copy multiple wallet addresses
   */
  buildCopyMultipleWalletsKeyboard: (
    wallets: Array<{ network: string; address: string }>,
  ): TelegramBot.InlineKeyboardMarkup => {
    const buttons = wallets.map(
      (wallet, index) =>
        ({
          text: '📋 sao chép địa chỉ ví',
          copy_text: { text: wallet.address },
        }) as any,
    );

    // Chia buttons thành các hàng, mỗi hàng tối đa 2 buttons
    const rows: TelegramBot.InlineKeyboardButton[][] = [];
    for (let i = 0; i < buttons.length; i += 2) {
      rows.push(buttons.slice(i, i + 2));
    }

    return {
      inline_keyboard: rows,
    };
  },

  /**
   * Tạo inline keyboard cho copy partner wallet (sử dụng lại buildCopyWalletKeyboard)
   */
  buildCopyPartnerWalletKeyboard: (
    walletAddress: string,
  ): TelegramBot.InlineKeyboardMarkup => {
    return MessageBuilder.buildCopyWalletKeyboard(walletAddress);
  },

  /**
   * Tạo inline keyboard với nút /help
   */
  buildHelpKeyboard: (): TelegramBot.InlineKeyboardMarkup => {
    return {
      inline_keyboard: [
        [
          {
            text: '❓ Hướng dẫn / Help',
            callback_data: 'help',
          },
        ],
      ],
    };
  },

  /**
   * Merge keyboard hiện có với nút /help
   * Nếu keyboard đã có, thêm nút /help vào hàng cuối cùng hoặc tạo hàng mới
   */
  mergeKeyboardWithHelp: (
    keyboard?: TelegramBot.InlineKeyboardMarkup,
  ): TelegramBot.InlineKeyboardMarkup => {
    const helpButton: TelegramBot.InlineKeyboardButton = {
      text: '❓ Hướng dẫn / Help',
      callback_data: 'help',
    };

    // Nếu không có keyboard, tạo mới chỉ với nút /help
    if (!keyboard || !keyboard.inline_keyboard) {
      return MessageBuilder.buildHelpKeyboard();
    }

    // Lấy keyboard hiện có
    const existingKeyboard = [...keyboard.inline_keyboard];

    // Kiểm tra xem đã có nút /help chưa
    const hasHelpButton = existingKeyboard.some((row) =>
      row.some((button) => button.callback_data === 'help'),
    );

    if (hasHelpButton) {
      // Nếu đã có nút /help, trả về keyboard hiện có
      return keyboard;
    }

    // Thêm nút /help vào hàng cuối cùng nếu hàng đó còn chỗ (tối đa 2 nút/hàng)
    const lastRow = existingKeyboard[existingKeyboard.length - 1];
    if (lastRow && lastRow.length < 2) {
      // Thêm vào hàng cuối nếu còn chỗ
      lastRow.push(helpButton);
    } else {
      // Tạo hàng mới cho nút /help
      existingKeyboard.push([helpButton]);
    }

    return {
      inline_keyboard: existingKeyboard,
    };
  },

  /**
   * Tạo keyboard với các nút network cho Master Fund (Admin/Dev)
   * Networks: BEP20, ERC20, SOL, TON, TRC20, Partner Deposit Wallet
   */
  buildMasterFundNetworkKeyboard: (
    wallets: Array<{ network: string; address: string }>,
    partnerWalletAddress: string,
  ): TelegramBot.InlineKeyboardMarkup => {
    // Map network names từ API với display names
    const networkMap: Record<string, string> = {
      BEP20: 'BEP20',
      ERC20: 'ERC20',
      SOL: 'SOL',
      TON: 'TON',
      TRC20: 'TRC20',
    };

    // Tìm các wallets từ API
    const walletMap = new Map<string, string>();
    wallets.forEach((wallet) => {
      const networkName = wallet.network.toUpperCase();
      if (networkMap[networkName]) {
        walletMap.set(networkName, wallet.address);
      }
    });

    // Tạo buttons cho các networks
    // Chỉ lưu network name trong callback_data để tránh vượt quá giới hạn 64 bytes
    const buttons: TelegramBot.InlineKeyboardButton[][] = [];

    // Hàng 1: BEP20, ERC20
    buttons.push([
      {
        text: 'BEP20',
        callback_data: 'master_wallet_BEP20',
      },
      {
        text: 'ERC20',
        callback_data: 'master_wallet_ERC20',
      },
    ]);

    // Hàng 2: SOL, TON
    buttons.push([
      {
        text: 'SOL',
        callback_data: 'master_wallet_SOL',
      },
      {
        text: 'TON',
        callback_data: 'master_wallet_TON',
      },
    ]);

    // Hàng 3: TRC20
    buttons.push([
      {
        text: 'TRC20',
        callback_data: 'master_wallet_TRC20',
      },
    ]);

    // Hàng 4: Partner Deposit Wallet
    buttons.push([
      {
        text: 'Partner Deposit Wallet',
        callback_data: 'master_wallet_PARTNER',
      },
    ]);

    return {
      inline_keyboard: buttons,
    };
  },

  /**
   * Tạo message hiển thị wallet address với nút copy
   */
  buildMasterFundWalletMessage: (network: string, address: string): string => {
    const networkLabel = escapeMarkdownV2(`${network} Address:`);
    return `*${networkLabel}*\n\n🔴 \`${escapeMarkdownV2(address)}\``;
  },
};
