import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { MongooseModule } from '@nestjs/mongoose';
import { AlixpayService } from './services/alixpay.service';
import { AlixpayControllerService } from './controllers/alixpay.controller';
import { MasterFundConfigService } from './services/master-fund-config.service';
import { MasterFundConfig, MasterFundConfigSchema } from './schemas/master-fund-config.schema';
import { AuthModule } from '../auth/auth.module';
import { DiscordWebhookService } from '@shared/services/discord-webhook.service';

@Module({
  imports: [
    AuthModule,
    HttpModule,
    MongooseModule.forFeature([
      { name: MasterFundConfig.name, schema: MasterFundConfigSchema },
    ]),
  ],
  providers: [
    AlixpayService,
    AlixpayControllerService,
    MasterFundConfigService,
    DiscordWebhookService,
  ],
  exports: [AlixpayService, AlixpayControllerService, MasterFundConfigService],
})
export class AlixpayModule {}
