/**
 * Keyboard Builder - Quản lý tất cả inline keyboards của Telegram Bot
 * Tổ chức và tập trung tất cả logic tạo keyboard vào một nơi
 */

import TelegramBot from 'node-telegram-bot-api';

/**
 * Interface cho Partner
 */
export interface Partner {
  name: string;
  displayName: string;
  walletAddress?: string;
}

/**
 * Constants cho các text và callback_data phổ biến
 */
const KEYBOARD_TEXTS = {
  HELP: '❓ Bấm vào đây để xem hướng dẫn sử dụng',
  COPY_WALLET: '📋 sao chép địa chỉ ví',
  CANCEL: '❌ Hủy',
  STOP_SETUP: '❌ Ngưng cài đặt',
  BUY_CARD_FUND: '🏦 Buy Card Fund',
  PARTNER_ICON: '🏢',
  ADD_PARTNER: '➕ Thêm Partner',
  EDIT_PARTNER: '✏️ Chỉnh sửa',
  DELETE_PARTNER: '🗑️ Xóa Partner',
  REFRESH_PARTNERS: '🔄 Làm mới',
  BACK_TO_ADMIN: '🔙 Về Admin Panel',
} as const;

const CALLBACK_DATA = {
  HELP: 'help',
  MONITOR_CANCEL: 'monitor_cancel',
  THRESHOLD_CANCEL: 'threshold_cancel',
  MASTER_THRESHOLD_CANCEL: 'master_threshold_cancel',
} as const;

/**
 * Helper functions để tạo buttons và rows
 */
const KeyboardHelpers = {
  /**
   * Tạo button copy wallet
   */
  createCopyWalletButton(
    address: string,
    text: string = KEYBOARD_TEXTS.COPY_WALLET,
  ): TelegramBot.InlineKeyboardButton {
    return {
      text,
      copy_text: { text: address },
    } as any;
  },

  /**
   * Tạo button với callback_data
   */
  createButton(
    text: string,
    callbackData: string,
  ): TelegramBot.InlineKeyboardButton {
    return {
      text,
      callback_data: callbackData,
    };
  },

  /**
   * Chia buttons thành rows (mỗi row có buttonsPerRow buttons)
   */
  createRowsFromButtons(
    buttons: TelegramBot.InlineKeyboardButton[],
    buttonsPerRow: number = 2,
  ): TelegramBot.InlineKeyboardButton[][] {
    const rows: TelegramBot.InlineKeyboardButton[][] = [];
    for (let i = 0; i < buttons.length; i += buttonsPerRow) {
      rows.push(buttons.slice(i, i + buttonsPerRow));
    }
    return rows;
  },

  /**
   * Tạo keyboard từ rows
   */
  createKeyboard(
    rows: TelegramBot.InlineKeyboardButton[][],
  ): TelegramBot.InlineKeyboardMarkup {
    return {
      inline_keyboard: rows,
    };
  },
};

/**
 * Keyboard Builder - Tập trung tất cả logic tạo keyboard
 */
export const KeyboardBuilder = {
  /**
   * ===========================================
   * HELP KEYBOARD
   * ===========================================
   */

  /**
   * Tạo keyboard với nút /help
   */
  buildHelpKeyboard(): TelegramBot.InlineKeyboardMarkup {
    return KeyboardHelpers.createKeyboard([
      [KeyboardHelpers.createButton(KEYBOARD_TEXTS.HELP, CALLBACK_DATA.HELP)],
    ]);
  },

  /**
   * Merge keyboard hiện có với nút /help
   * @param keyboard - Keyboard cần merge
   * @param forceAdd - Bắt buộc thêm help button ngay cả khi đã có (mặc định: false)
   */
  mergeKeyboardWithHelp(
    keyboard?: TelegramBot.InlineKeyboardMarkup,
    forceAdd: boolean = false,
  ): TelegramBot.InlineKeyboardMarkup {
    const helpButton = KeyboardHelpers.createButton(
      KEYBOARD_TEXTS.HELP,
      CALLBACK_DATA.HELP,
    );

    if (!keyboard || !keyboard.inline_keyboard) {
      return KeyboardBuilder.buildHelpKeyboard();
    }

    const existingKeyboard = [...keyboard.inline_keyboard];

    if (!forceAdd) {
      const hasHelpButton = existingKeyboard.some((row) =>
        row.some((button) => button.callback_data === CALLBACK_DATA.HELP),
      );

      if (hasHelpButton) {
        return keyboard;
      }
    }

    const lastRow = existingKeyboard[existingKeyboard.length - 1];
    if (lastRow && lastRow.length < 2) {
      lastRow.push(helpButton);
    } else {
      existingKeyboard.push([helpButton]);
    }

    return KeyboardHelpers.createKeyboard(existingKeyboard);
  },

  /**
   * ===========================================
   * WALLET COPY KEYBOARDS
   * ===========================================
   */

  /**
   * Tạo keyboard cho copy wallet address(es) - hỗ trợ cả 1 và nhiều wallets
   * @param wallets - Địa chỉ ví (string) hoặc mảng các wallet với network và address
   * @param buttonText - Text hiển thị trên button (mặc định: "📋 sao chép địa chỉ ví")
   * @param buttonsPerRow - Số buttons mỗi row (mặc định: 2)
   * @param includeHelp - Tự động thêm nút help (mặc định: false - vì sendMessageWithKeyboard đã tự động merge)
   */
  buildCopyMultipleWalletsKeyboard(
    wallets: string | Array<{ network: string; address: string }>,
    buttonText?: string,
    buttonsPerRow: number = 2,
    includeHelp: boolean = false,
  ): TelegramBot.InlineKeyboardMarkup {
    // Xử lý trường hợp nhận string (1 wallet) hoặc array
    const walletArray: string[] =
      typeof wallets === 'string'
        ? [wallets]
        : wallets.map((wallet) => wallet.address);

    const buttons = walletArray.map((address) =>
      KeyboardHelpers.createCopyWalletButton(address, buttonText),
    );

    const rows = KeyboardHelpers.createRowsFromButtons(buttons, buttonsPerRow);

    // Tự động thêm nút help nếu được yêu cầu
    if (includeHelp) {
      const helpButton = KeyboardHelpers.createButton(
        KEYBOARD_TEXTS.HELP,
        CALLBACK_DATA.HELP,
      );

      const lastRow = rows[rows.length - 1];
      if (lastRow && lastRow.length < 2) {
        lastRow.push(helpButton);
      } else {
        rows.push([helpButton]);
      }
    }

    return KeyboardHelpers.createKeyboard(rows);
  },

  /**
   * ===========================================
   * MASTER FUND KEYBOARDS
   * ===========================================
   */

  /**
   * Tạo keyboard với các nút network cho Master Fund
   * @param networksOrWallets - Mảng các network options [{text, callbackData}] hoặc wallets (backward compatibility)
   * @param buttonsPerRowOrPartnerWallet - Số buttons mỗi row hoặc partnerWalletAddress (backward compatibility)
   * @param buttonsPerRow - Số buttons mỗi row (mặc định: 2) - chỉ dùng khi tham số đầu là networks
   */
  buildMasterFundNetworkKeyboard(
    networksOrWallets?: Array<
      | { text: string; callbackData: string }
      | { network: string; address: string }
    >,
    buttonsPerRowOrPartnerWallet?: number | string,
    buttonsPerRow: number = 2,
  ): TelegramBot.InlineKeyboardMarkup {
    const defaultNetworks = [
      { text: 'BEP20', callbackData: 'master_wallet_BEP20' },
      { text: 'ERC20', callbackData: 'master_wallet_ERC20' },
      { text: 'SOL', callbackData: 'master_wallet_SOL' },
      { text: 'TON', callbackData: 'master_wallet_TON' },
      { text: 'TRC20', callbackData: 'master_wallet_TRC20' },
      { text: 'Partner Deposit Wallet', callbackData: 'master_wallet_PARTNER' },
    ];

    // Backward compatibility: kiểm tra nếu là wallets array (có address property)
    let networks: Array<{ text: string; callbackData: string }>;
    let actualButtonsPerRow = buttonsPerRow;

    if (!networksOrWallets || networksOrWallets.length === 0) {
      networks = defaultNetworks;
    } else if ('address' in networksOrWallets[0]) {
      // Backward compatibility: bỏ qua wallets và partnerWalletAddress
      networks = defaultNetworks;
      if (typeof buttonsPerRowOrPartnerWallet === 'number') {
        actualButtonsPerRow = buttonsPerRowOrPartnerWallet;
      }
    } else {
      networks = networksOrWallets as Array<{
        text: string;
        callbackData: string;
      }>;
      if (typeof buttonsPerRowOrPartnerWallet === 'number') {
        actualButtonsPerRow = buttonsPerRowOrPartnerWallet;
      }
    }

    const networkButtons = networks.map((n) =>
      KeyboardHelpers.createButton(n.text, n.callbackData),
    );

    // Xử lý đặc biệt: TRC20 và Partner Deposit Wallet nên ở riêng row
    const rows: TelegramBot.InlineKeyboardButton[][] = [];
    const regularNetworks = networkButtons.slice(0, -2); // BEP20, ERC20, SOL, TON
    const specialNetworks = networkButtons.slice(-2); // TRC20, Partner

    // Chia regular networks thành rows
    for (let i = 0; i < regularNetworks.length; i += actualButtonsPerRow) {
      rows.push(regularNetworks.slice(i, i + actualButtonsPerRow));
    }

    // Thêm TRC20 riêng
    if (specialNetworks[0]) {
      rows.push([specialNetworks[0]]);
    }

    // Thêm Partner Deposit Wallet riêng
    if (specialNetworks[1]) {
      rows.push([specialNetworks[1]]);
    }

    return KeyboardHelpers.createKeyboard(rows);
  },

  /**
   * ===========================================
   * PARTNER SELECTION KEYBOARDS
   * ===========================================
   */

  /**
   * Tạo keyboard chọn partner cho monitoring
   * @param partners - Danh sách partners
   * @param callbackPrefix - Prefix cho callback_data (mặc định: "monitor_partner_")
   * @param buttonsPerRow - Số buttons mỗi row (mặc định: 2)
   * @param cancelText - Text cho nút hủy (mặc định: "❌ Hủy")
   * @param cancelCallback - Callback_data cho nút hủy (mặc định: "monitor_cancel")
   */
  buildPartnerSelectionKeyboard(
    partners: Partner[],
    callbackPrefix: string = 'monitor_partner_',
    buttonsPerRow: number = 2,
    cancelText?: string,
    cancelCallback?: string,
  ): TelegramBot.InlineKeyboardMarkup {
    if (!partners || partners.length === 0) {
      return KeyboardHelpers.createKeyboard([
        [
          KeyboardHelpers.createButton(
            KEYBOARD_TEXTS.BUY_CARD_FUND,
            `${callbackPrefix}buycard`,
          ),
        ],
        [
          KeyboardHelpers.createButton(
            cancelText || KEYBOARD_TEXTS.CANCEL,
            cancelCallback || CALLBACK_DATA.MONITOR_CANCEL,
          ),
        ],
      ]);
    }

    const buttons = partners.map((partner) =>
      KeyboardHelpers.createButton(
        `${KEYBOARD_TEXTS.PARTNER_ICON} ${partner.displayName}`,
        `${callbackPrefix}${partner.name}`,
      ),
    );

    const rows = KeyboardHelpers.createRowsFromButtons(buttons, buttonsPerRow);
    rows.push([
      KeyboardHelpers.createButton(
        cancelText || KEYBOARD_TEXTS.CANCEL,
        cancelCallback || CALLBACK_DATA.MONITOR_CANCEL,
      ),
    ]);

    return KeyboardHelpers.createKeyboard(rows);
  },

  /**
   * Tạo keyboard chọn partner cho view buycard
   * @param partners - Danh sách partners
   * @param callbackPrefix - Prefix cho callback_data (mặc định: "view_partner_")
   * @param buttonsPerRow - Số buttons mỗi row (mặc định: 2)
   * @param icon - Icon hiển thị trước tên partner (mặc định: " ")
   */
  buildPartnerViewKeyboard(
    partners: Partner[],
    callbackPrefix: string = 'view_partner_',
    buttonsPerRow: number = 2,
    icon: string = ' ',
  ): TelegramBot.InlineKeyboardMarkup {
    const buttons = partners.map((partner) =>
      KeyboardHelpers.createButton(
        `${icon}${partner.displayName}`,
        `${callbackPrefix}${partner.name}`,
      ),
    );

    const rows = KeyboardHelpers.createRowsFromButtons(buttons, buttonsPerRow);
    return KeyboardHelpers.createKeyboard(rows);
  },

  /**
   * Tạo keyboard quản lý partner (Admin)
   */
  buildPartnerManagementKeyboard(): TelegramBot.InlineKeyboardMarkup {
    return KeyboardHelpers.createKeyboard([
      [
        KeyboardHelpers.createButton(
          KEYBOARD_TEXTS.ADD_PARTNER,
          'admin_add_partner',
        ),
        KeyboardHelpers.createButton(
          KEYBOARD_TEXTS.EDIT_PARTNER,
          'admin_edit_partner',
        ),
      ],
      [
        KeyboardHelpers.createButton(
          KEYBOARD_TEXTS.DELETE_PARTNER,
          'admin_delete_partner',
        ),
        KeyboardHelpers.createButton(
          KEYBOARD_TEXTS.REFRESH_PARTNERS,
          'admin_refresh_partners',
        ),
      ],
      [
        KeyboardHelpers.createButton(
          KEYBOARD_TEXTS.BACK_TO_ADMIN,
          'admin_panel',
        ),
      ],
    ]);
  },

  /**
   * ===========================================
   * THRESHOLD SELECTION KEYBOARDS
   * ===========================================
   */

  /**
   * Tạo keyboard chọn ngưỡng cho Buy Card monitoring
   * @param thresholds - Mảng các threshold options [{text, callbackData}]
   * @param cancelText - Text cho nút hủy (mặc định: "❌ Ngưng cài đặt")
   * @param cancelCallback - Callback_data cho nút hủy (mặc định: "threshold_cancel")
   */
  buildBuyCardThresholdKeyboard(
    thresholds?: Array<{ text: string; callbackData: string }>,
    cancelText?: string,
    cancelCallback?: string,
  ): TelegramBot.InlineKeyboardMarkup {
    const defaultThresholds = [
      { text: '200 USDT', callbackData: 'threshold_200' },
      { text: '500 USDT', callbackData: 'threshold_500' },
      { text: '1000 USDT', callbackData: 'threshold_1000' },
      { text: 'Số khác', callbackData: 'threshold_custom' },
    ];

    const thresholdButtons = (thresholds || defaultThresholds).map((t) =>
      KeyboardHelpers.createButton(t.text, t.callbackData),
    );

    const rows = KeyboardHelpers.createRowsFromButtons(thresholdButtons, 2);
    rows.push([
      KeyboardHelpers.createButton(
        cancelText || KEYBOARD_TEXTS.STOP_SETUP,
        cancelCallback || CALLBACK_DATA.THRESHOLD_CANCEL,
      ),
    ]);

    return KeyboardHelpers.createKeyboard(rows);
  },

  /**
   * Tạo keyboard chọn ngưỡng cho Master Fund monitoring
   * @param thresholds - Mảng các threshold options [{text, callbackData}]
   * @param cancelText - Text cho nút hủy (mặc định: "❌ Ngưng cài đặt")
   * @param cancelCallback - Callback_data cho nút hủy (mặc định: "master_threshold_cancel")
   */
  buildMasterFundThresholdKeyboard(
    thresholds?: Array<{ text: string; callbackData: string }>,
    cancelText?: string,
    cancelCallback?: string,
  ): TelegramBot.InlineKeyboardMarkup {
    const defaultThresholds = [
      { text: '500 USDT', callbackData: 'master_threshold_500' },
      { text: '1000 USDT', callbackData: 'master_threshold_1000' },
      { text: '1500 USDT', callbackData: 'master_threshold_1500' },
      { text: 'Số khác', callbackData: 'master_threshold_custom' },
    ];

    const thresholdButtons = (thresholds || defaultThresholds).map((t) =>
      KeyboardHelpers.createButton(t.text, t.callbackData),
    );

    const rows = KeyboardHelpers.createRowsFromButtons(thresholdButtons, 2);
    rows.push([
      KeyboardHelpers.createButton(
        cancelText || KEYBOARD_TEXTS.STOP_SETUP,
        cancelCallback || CALLBACK_DATA.MASTER_THRESHOLD_CANCEL,
      ),
    ]);

    return KeyboardHelpers.createKeyboard(rows);
  },

  /**
   * ===========================================
   * INTERVAL SELECTION KEYBOARDS
   * ===========================================
   */

  /**
   * Tạo keyboard chọn interval cho Master Fund monitoring
   * @param intervals - Mảng các interval options [{text, callbackData}]
   * @param buttonsPerRow - Số buttons mỗi row (mặc định: 2)
   */
  buildMasterFundIntervalKeyboard(
    intervals?: Array<{ text: string; callbackData: string }>,
    buttonsPerRow: number = 2,
  ): TelegramBot.InlineKeyboardMarkup {
    const defaultIntervals = [
      { text: '10 phút', callbackData: 'master_interval_10' },
      { text: '15 phút', callbackData: 'master_interval_15' },
      { text: '30 phút', callbackData: 'master_interval_30' },
    ];

    const intervalButtons = (intervals || defaultIntervals).map((i) =>
      KeyboardHelpers.createButton(i.text, i.callbackData),
    );

    const rows = KeyboardHelpers.createRowsFromButtons(
      intervalButtons,
      buttonsPerRow,
    );
    return KeyboardHelpers.createKeyboard(rows);
  },
};
