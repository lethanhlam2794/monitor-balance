import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { TransfiHoldstationService } from './services/transfi-holdstation.service';
import { TransfiHoldstationControllerService } from './controllers/transfi-holdstation.controller';
import { DiscordWebhookService } from '@shared/services/discord-webhook.service';
import { AuthModule } from '../auth/auth.module';

@Module({
  imports: [HttpModule, AuthModule],
  providers: [
    TransfiHoldstationService,
    TransfiHoldstationControllerService,
    DiscordWebhookService,
  ],
  exports: [TransfiHoldstationService, TransfiHoldstationControllerService],
})
export class TransfiHoldstationModule {}
