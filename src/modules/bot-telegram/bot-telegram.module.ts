// Import các thư viện cần thiết
import { Module, forwardRef } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { CacheModule } from '@nestjs/cache-manager';
import { HttpModule } from '@nestjs/axios';

// Import model, service và controller
import { BotService } from './bot.service';
import { BotController } from './bot.controller';
import { UserModel, userSchema } from '../auth/auth.model';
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

// Import modules
import { AuthModule } from '../auth/auth.module';
import { BalanceBscModule } from '../balance-bsc/balance-bsc.module';
import { AlixpayModule } from '../alixpay/alixpay.module';
import { TransfiHoldstationModule } from '../transfi-holdstation/transfi-holdstation.module';
import { CronModule } from '../cron/cron.module';

/**
 * Bot Telegram Module
 * Quản lý Telegram Bot functionality
 */
@Module({
  imports: [
    // Import AuthModule để sử dụng AuthService
    AuthModule,
    // Import BalanceBscModule để sử dụng các services liên quan đến balance BSC
    BalanceBscModule,
    // Import AlixpayModule để sử dụng AlixpayControllerService
    AlixpayModule,
    // Import TransfiHoldstationModule để sử dụng TransfiHoldstationControllerService
    TransfiHoldstationModule,
    // Import CronModule để sử dụng MasterFundMonitoringService
    forwardRef(() => CronModule),
    // HttpModule cho DiscordWebhookService
    HttpModule,
    // Cache Module cho Redis caching
    CacheModule.register(),
    // Đăng ký UserModel với Mongoose
    MongooseModule.forFeature([{ name: UserModel.name, schema: userSchema }]),
  ],
  controllers: [BotController],
  providers: [
    BotService,
    DiscordWebhookService,
    // Các service con
    BotCoreService,
    BotCommandsService,
    BotCallbacksService,
    BotMessagesService,
    BotTransfiService,
    BotPartnerService,
    BotAdminService,
    BotHelpersService,
  ],
  exports: [BotService], // Export để có thể sử dụng ở nơi khác
})
export class BotTelegramModule {}
