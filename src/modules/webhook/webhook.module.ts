import { Module, forwardRef } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { HttpModule } from '@nestjs/axios';
import { CacheModule } from '@nestjs/cache-manager';

import { WebhookController } from './webhook.controller';
import { WebhookService } from './webhook.service';
import {
  WebhookEvent,
  WebhookEventSchema,
} from './schemas/webhook-event.schema';
import { DiscordWebhookService } from '@shared/services/discord-webhook.service';
import { TransfiHoldstationModule } from '../transfi-holdstation/transfi-holdstation.module';
import { BotTelegramModule } from '../bot-telegram/bot-telegram.module';
import { AuthModule } from '../auth/auth.module';

/**
 * Webhook Module
 * Quản lý việc nhận và xử lý webhook từ các đối tác
 */
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: WebhookEvent.name, schema: WebhookEventSchema },
    ]),
    HttpModule,
    CacheModule.register(),
    TransfiHoldstationModule,
    forwardRef(() => BotTelegramModule),
    AuthModule,
  ],
  controllers: [WebhookController],
  providers: [WebhookService, DiscordWebhookService],
  exports: [WebhookService],
})
export class WebhookModule {}
