/**
 * Enum cho các Bot Commands
 * Quản lý tất cả commands của Telegram Bot
 */

export enum BotCommands {
  // ===========================================
  // BASIC COMMANDS (Tất cả users)
  // ===========================================
  START = '/start',
  HELP = '/help',
  PROFILE = '/profile',
  VIEW_BUYCARD = '/view_buycard',
  MONITOR_BUY_CARD = '/monitor_buy_card',
  OFF_MONITOR_BUY_CARD = '/off_monitor_buy_card',
  MASTERFUND_VINACHAIN = '/masterfund_vinachain',
  MONITOR_MASTER_FUND = '/monitor_master_fund',
  OFF_MONITOR_MASTER_FUND = '/off_monitor_master_fund',
  // ===========================================
  // ADVANCED COMMANDS (Advanced User trở lên)
  // ===========================================
  ADVANCED = '/advanced',

  // ===========================================
  // ADMIN COMMANDS (Admin trở lên)
  // ===========================================
  MASTERFUND_TRANSFI = '/masterfund_transfi',
  ADMIN = '/admin',
  STATS = '/stats',
  USERS = '/users',
  PARTNERS = '/partners',
  ADD_PARTNER = '/add_partner',
  EDIT_PARTNER = '/edit_partner',
  DELETE_PARTNER = '/delete_partner',
  CLEAR_CACHE = '/clear_cache',
  API_STATUS = '/api_status',

  // ===========================================
  // DEV COMMANDS (Dev only)
  // ===========================================
  DEV = '/dev',
  LOGS = '/logs',
  DEBUG = '/debug',
  SPAM = '/spam',
}

/**
 * Mô tả cho từng command
 */
export const COMMAND_DESCRIPTIONS: Record<BotCommands, string> = {
  [BotCommands.START]: 'Khởi động bot',
  [BotCommands.HELP]: 'Xem hướng dẫn này',
  [BotCommands.PROFILE]: 'Xem thông tin profile',
  [BotCommands.VIEW_BUYCARD]: 'Xem balance Buy Card Fund',
  [BotCommands.MONITOR_BUY_CARD]: 'Đặt lịch nhắc kiểm tra balance buy card',
  [BotCommands.OFF_MONITOR_BUY_CARD]: 'Tắt nhắc nhở kiểm tra balance buy card',
  [BotCommands.MASTERFUND_VINACHAIN]:
    'Xem thông tin quỹ đối ứng quốc tế Vinachain',
  [BotCommands.MONITOR_MASTER_FUND]:
    'Đặt lịch nhắc kiểm tra quỹ đối ứng quốc tế (với menu)',
  [BotCommands.OFF_MONITOR_MASTER_FUND]:
    'Tắt nhắc nhở kiểm tra quỹ đối ứng quốc tế',
  [BotCommands.MASTERFUND_TRANSFI]: 'Xem thông tin quỹ đối ứng nội địa',
  [BotCommands.ADVANCED]: 'Tính năng nâng cao (đang phát triển)',
  [BotCommands.ADMIN]: 'Panel quản trị',
  [BotCommands.STATS]: 'Thống kê hệ thống',
  [BotCommands.USERS]: 'Quản lý users (đang phát triển)',
  [BotCommands.PARTNERS]: 'Quản lý partners',
  [BotCommands.ADD_PARTNER]: 'Thêm partner mới',
  [BotCommands.EDIT_PARTNER]: 'Chỉnh sửa partner',
  [BotCommands.DELETE_PARTNER]: 'Xóa partner',
  [BotCommands.CLEAR_CACHE]: 'Xóa cache balance',
  [BotCommands.API_STATUS]: 'Xem trạng thái API keys',
  [BotCommands.DEV]: 'Developer tools (đang phát triển)',
  [BotCommands.LOGS]: 'Xem system logs (đang phát triển)',
  [BotCommands.DEBUG]: 'Debug mode (đang phát triển)',
  [BotCommands.SPAM]: 'Spam call API Buy Card (Dev only)',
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
    BotCommands.MASTERFUND_TRANSFI,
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
