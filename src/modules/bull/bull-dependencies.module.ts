import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { MongooseModule } from '@nestjs/mongoose';
import { CacheModule } from '@nestjs/cache-manager';
import {
  Reminder,
  ReminderSchema,
} from '../balance-bsc/schemas/reminder.schema';
import { Partner, PartnerSchema } from '../balance-bsc/schemas/partner.schema';
import { EtherscanService } from '../balance-bsc/etherscan.service';
import { ReminderService } from '../balance-bsc/services/reminder.service';
import { PartnerService } from '../balance-bsc/services/partner.service';
import { DiscordWebhookService } from '@shared/services/discord-webhook.service';

@Module({
  imports: [
    HttpModule,
    MongooseModule.forFeature([
      { name: Reminder.name, schema: ReminderSchema },
      { name: Partner.name, schema: PartnerSchema },
    ]),
    CacheModule.register(),
  ],
  providers: [
    EtherscanService,
    ReminderService,
    PartnerService,
    DiscordWebhookService,
  ],
  exports: [
    EtherscanService,
    ReminderService,
    PartnerService,
    DiscordWebhookService,
  ],
})
export class BullDependenciesModule {}
