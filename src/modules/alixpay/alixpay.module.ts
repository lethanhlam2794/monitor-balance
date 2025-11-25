import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { AlixpayService } from './services/alixpay.service';
import { AlixpayControllerService } from './controllers/alixpay.controller';
import { AuthModule } from '../auth/auth.module';
import { DiscordWebhookService } from '@shared/services/discord-webhook.service';

@Module({
  imports: [AuthModule, HttpModule],
  providers: [
    AlixpayService,
    AlixpayControllerService,
    DiscordWebhookService,
  ],
  exports: [AlixpayService, AlixpayControllerService],
})
export class AlixpayModule {}
