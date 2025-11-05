import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { MasterFundTransfiService } from './services/masterfund-transfi.service';
import { MasterFundTransfiControllerService } from './controllers/masterfund-transfi.controller';
import { DiscordWebhookService } from '@shared/services/discord-webhook.service';
import { AuthModule } from '../auth/auth.module';

@Module({
  imports: [HttpModule, AuthModule],
  providers: [
    MasterFundTransfiService,
    MasterFundTransfiControllerService,
    DiscordWebhookService,
  ],
  exports: [MasterFundTransfiService, MasterFundTransfiControllerService],
})
export class MasterFundTransfiModule {}
