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

// Import modules
import { AuthModule } from '../auth/auth.module';
import { BalanceBscModule } from '../balance-bsc/balance-bsc.module';
import { MasterFundVinachainModule } from '../masterfund-vinachain/masterfund-vinachain.module';
import { MasterFundTransfiModule } from '../masterfund-transfi/masterfund-transfi.module';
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
    // Import MasterFundVinachainModule để sử dụng MasterFundVinachainControllerService
    MasterFundVinachainModule,
    // Import MasterFundTransfiModule để sử dụng MasterFundTransfiControllerService
    MasterFundTransfiModule,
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
  providers: [BotService, DiscordWebhookService],
  exports: [BotService], // Export để có thể sử dụng ở nơi khác
})
export class BotTelegramModule {}
