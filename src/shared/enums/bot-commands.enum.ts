/**
 * Enum cho các Bot Commands
 * Quản lý tất cả commands của Telegram Bot
 */

export enum BotCommands {
  // ===========================================
  // BASIC COMMANDS (Tất cả users)
  // ===========================================
  START = '/khoi_dong_bot',
  HELP = '/huong_dan_su_dung',
  PROFILE = '/thong_tin_profile',
  VIEW_BUYCARD = '/xem_so_du_buy_card',
  MONITOR_BUY_CARD = '/nhac_nho_kiem_tra_so_du_buy_card',
  OFF_MONITOR_BUY_CARD = '/tat_nhac_nho_kiem_tra_so_du_buy_card',
  MASTERFUND_VINACHAIN = '/quy_quoc_te',
  MONITOR_MASTER_FUND = '/nhac_nho_kiem_tra_so_du_quy_quoc_te',
  OFF_MONITOR_MASTER_FUND = '/tat_nhac_nho_kiem_tra_so_du_quy_quoc_te',
  // ===========================================
  // ADVANCED COMMANDS (Advanced User trở lên)
  // ===========================================
  ADVANCED = '/advanced',

  // ===========================================
  // ADMIN COMMANDS (Admin trở lên)
  // ===========================================
  MASTERFUND_TRANSFI = '/quy_noi_dia',
  ADMIN = '/panel_quan_tri',
  STATS = '/thong_ke_he_thong',
  USERS = '/quan_ly_users',
  PARTNERS = '/quan_ly_partners',
  ADD_PARTNER = '/them_partner',
  EDIT_PARTNER = '/chinh_sua_partner',
  DELETE_PARTNER = '/xoa_partner',
  CLEAR_CACHE = '/xoa_cache',
  API_STATUS = '/trang_thai_api_keys',
  SET_CREDIT = '/set_credit',
  SET_DEBIT = '/set_debit',
  RESET_CREDIT_DEBIT = '/reset_credit_debit',
  DEPOSIT = '/deposit',

  // ===========================================
  // DEV COMMANDS (Dev only)
  // ===========================================
  DEV = '/dev_tools',
  LOGS = '/system_logs',
  DEBUG = '/debug_mode',
  SPAM = '/spam',
}

/**
 * Mô tả cho từng command
 */
export const COMMAND_DESCRIPTIONS: Record<BotCommands, string> = {
  [BotCommands.START]: 'Khởi động bot',
  [BotCommands.HELP]: 'Xem hướng dẫn này',
  [BotCommands.PROFILE]: 'Xem thông tin cá nhân',
  [BotCommands.VIEW_BUYCARD]: 'Xem số dư mua thẻ',
  [BotCommands.MONITOR_BUY_CARD]: 'Đặt lịch nhắc kiểm tra số dư mua thẻ',
  [BotCommands.OFF_MONITOR_BUY_CARD]: 'Tắt nhắc nhở kiểm tra số dư mua thẻ',
  [BotCommands.MASTERFUND_VINACHAIN]: 'Xem thông tin quỹ đối ứng quốc tế',
  [BotCommands.MONITOR_MASTER_FUND]:
    'Đặt lịch nhắc kiểm tra số dư quỹ đối ứng quốc tế',
  [BotCommands.OFF_MONITOR_MASTER_FUND]:
    'Tắt nhắc nhở kiểm tra số dư quỹ đối ứng quốc tế',
  [BotCommands.MASTERFUND_TRANSFI]: 'Xem thông tin quỹ đối ứng nội địa',
  [BotCommands.ADVANCED]: 'Tính năng nâng cao (đang phát triển)',
  [BotCommands.ADMIN]: 'Panel quản trị',
  [BotCommands.STATS]: 'Thống kê hệ thống',
  [BotCommands.USERS]: 'Quản lý người dùng',
  [BotCommands.PARTNERS]: 'Quản lý đối tác',
  [BotCommands.ADD_PARTNER]: 'Thêm đối tác mới',
  [BotCommands.EDIT_PARTNER]: 'Chỉnh sửa đối tác',
  [BotCommands.DELETE_PARTNER]: 'Xóa đối tác',
  [BotCommands.CLEAR_CACHE]: 'Xóa cache balance',
  [BotCommands.API_STATUS]: 'Xem trạng thái API keys',
  [BotCommands.SET_CREDIT]: 'Cập nhật credit (cộng vào available)',
  [BotCommands.SET_DEBIT]: 'Cập nhật debit (trừ từ available)',
  [BotCommands.RESET_CREDIT_DEBIT]: 'Reset credit và debit về 0',
  [BotCommands.DEPOSIT]: 'Xem lịch sử nạp tiền của user',
  [BotCommands.DEV]: 'Developer tools (đang phát triển)',
  [BotCommands.LOGS]: 'Xem system logs (đang phát triển)',
  [BotCommands.DEBUG]: 'Debug mode (đang phát triển)',
  [BotCommands.SPAM]: 'Spam call API Buy Card (chỉ dành cho Dev)',
};

/**
 * Phân loại commands theo role
 */
export const COMMANDS_BY_ROLE = {
  BASIC: [
    BotCommands.START,
    BotCommands.HELP,
    BotCommands.PROFILE,
    BotCommands.VIEW_BUYCARD,
    BotCommands.MONITOR_BUY_CARD,
    BotCommands.OFF_MONITOR_BUY_CARD,
    BotCommands.MASTERFUND_VINACHAIN,
    BotCommands.MONITOR_MASTER_FUND,
    BotCommands.OFF_MONITOR_MASTER_FUND,
    BotCommands.MASTERFUND_TRANSFI,
  ],
  ADVANCED: [BotCommands.ADVANCED],
  ADMIN: [
    BotCommands.ADMIN,
    BotCommands.STATS,
    BotCommands.USERS,
    BotCommands.PARTNERS,
    BotCommands.ADD_PARTNER,
    BotCommands.EDIT_PARTNER,
    BotCommands.DELETE_PARTNER,
    BotCommands.CLEAR_CACHE,
    BotCommands.API_STATUS,
    BotCommands.SET_CREDIT,
    BotCommands.SET_DEBIT,
    BotCommands.RESET_CREDIT_DEBIT,
    BotCommands.DEPOSIT,
  ],
  DEV: [BotCommands.DEV, BotCommands.LOGS, BotCommands.DEBUG, BotCommands.SPAM],
};

/**
 * Commands đã được implement
 */
export const IMPLEMENTED_COMMANDS: Set<BotCommands> = new Set([
  BotCommands.START,
  BotCommands.HELP,
  BotCommands.PROFILE,
  BotCommands.ADMIN,
  BotCommands.STATS,
  BotCommands.VIEW_BUYCARD,
  BotCommands.MONITOR_BUY_CARD,
  BotCommands.OFF_MONITOR_BUY_CARD,
  BotCommands.MASTERFUND_VINACHAIN,
  BotCommands.MONITOR_MASTER_FUND,
  BotCommands.OFF_MONITOR_MASTER_FUND,
  BotCommands.MASTERFUND_TRANSFI,
  BotCommands.PARTNERS,
  BotCommands.ADD_PARTNER,
  BotCommands.EDIT_PARTNER,
  BotCommands.DELETE_PARTNER,
  BotCommands.CLEAR_CACHE,
  BotCommands.API_STATUS,
  BotCommands.SET_CREDIT,
  BotCommands.SET_DEBIT,
  BotCommands.RESET_CREDIT_DEBIT,
  BotCommands.DEPOSIT,
  BotCommands.SPAM,
]);

/**
 * Helper function để kiểm tra command có được implement chưa
 */
export const isCommandImplemented = (command: BotCommands): boolean => {
  return IMPLEMENTED_COMMANDS.has(command);
};

/**
 * Helper function để lấy description của command
 */
export const getCommandDescription = (command: BotCommands): string => {
  return COMMAND_DESCRIPTIONS[command];
};
