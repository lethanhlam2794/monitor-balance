import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';

@Injectable()
export class DiscordWebhookService {
  private readonly logger = new Logger(DiscordWebhookService.name);
  private readonly webhookUrl: string;

  constructor(
    private configService: ConfigService,
    private httpService: HttpService,
  ) {
    this.webhookUrl =
      this.configService.get<string>('DISCORD_WEBHOOK_URL') || '';
    if (!this.webhookUrl) {
      this.logger.warn(
        'DISCORD_WEBHOOK_URL not found in environment variables',
      );
    }
  }

  /**
   * Gửi audit log tùy biến vào Discord (raw error/message)
   */
  async auditWebhook(
    title: string,
    description: string,
    extra?: Record<string, unknown>,
  ): Promise<void> {
    try {
      if (!this.webhookUrl) {
        this.logger.warn('Discord webhook URL not configured, skipping audit');
        return;
      }

      // Giới hạn độ dài title (Discord limit: 256)
      const safeTitle = (title || 'Audit Log').slice(0, 256);
      // Giới hạn độ dài description (Discord limit: 4096)
      const safeDescription = (description || '').slice(0, 4096);

      const embed: any = {
        title: safeTitle,
        description: safeDescription,
        color: 0x5865f2, // blurple
        timestamp: new Date().toISOString(),
        footer: { text: 'Telegram Bot Monitoring System' },
      };

      if (extra && Object.keys(extra).length > 0) {
        try {
          // Xử lý circular reference và các giá trị không thể serialize
          const seen = new WeakSet();
          const jsonString = JSON.stringify(
            extra,
            (key, value) => {
              // Bỏ qua circular reference
              if (typeof value === 'object' && value !== null) {
                if (seen.has(value)) {
                  return '[Circular]';
                }
                seen.add(value);
              }
              // Xử lý các giá trị không thể serialize
              if (value === undefined) {
                return '[undefined]';
              }
              if (typeof value === 'function') {
                return '[Function]';
              }
              if (value instanceof Error) {
                return {
                  name: value.name,
                  message: value.message,
                  stack: value.stack,
                };
              }
              return value;
            },
            2,
          );

          // Giới hạn độ dài field value (Discord limit: 1024)
          // Trừ đi độ dài của code block markers: ```json\n và \n```
          const maxFieldLength = 1010;
          const json =
            '```json\n' + jsonString.slice(0, maxFieldLength) + '\n```';

          embed.fields = [
            {
              name: 'Details',
              value: json,
              inline: false,
            },
          ];
        } catch (jsonError) {
          // Nếu không thể stringify, gửi thông báo lỗi
          embed.fields = [
            {
              name: 'Details',
              value: '```\n[Error serializing data]\n```',
              inline: false,
            },
          ];
          this.logger.warn(
            'Failed to serialize extra data for webhook:',
            jsonError,
          );
        }
      }

      const payload = { embeds: [embed] };

      await firstValueFrom(
        this.httpService.post(this.webhookUrl, payload, {
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    } catch (error: any) {
      this.logger.error('Failed to send audit webhook:', error);
      // Log chi tiết lỗi để debug
      if (error?.response) {
        this.logger.error('Discord webhook error response:', {
          status: error.response.status,
          statusText: error.response.statusText,
          data: error.response.data,
        });
      }
    }
  }

  /**
   * Gửi thông báo lỗi API đến Discord
   */
  async sendApiErrorNotification(errorDetails: {
    primaryApiKey: string;
    fallbackApiKey: string;
    errorMessage: string;
    affectedUsers: Array<{
      telegramId: number;
      threshold: number;
      intervalMinutes: number;
      lastCheckedAt: Date | null;
      alertCount: number;
    }>;
    timestamp: Date;
  }): Promise<void> {
    try {
      if (!this.webhookUrl) {
        this.logger.warn(
          'Discord webhook URL not configured, skipping notification',
        );
        return;
      }

      const embed = {
        title: 'Etherscan API Error Alert',
        color: 0xff0000, // Red color
        fields: [
          {
            name: 'Primary API Key',
            value: `\`${errorDetails.primaryApiKey.substring(0, 8)}...\``,
            inline: true,
          },
          {
            name: 'Fallback API Key',
            value: `\`${errorDetails.fallbackApiKey.substring(0, 8)}...\``,
            inline: true,
          },
          {
            name: 'Error Message',
            value: `\`${errorDetails.errorMessage}\``,
            inline: false,
          },
          {
            name: 'Affected Users',
            value: errorDetails.affectedUsers.length.toString(),
            inline: true,
          },
          {
            name: 'Timestamp',
            value: `<t:${Math.floor(errorDetails.timestamp.getTime() / 1000)}:F>`,
            inline: true,
          },
        ],
        footer: {
          text: 'Telegram Bot Monitoring System',
        },
        timestamp: errorDetails.timestamp.toISOString(),
      };

      // Thêm chi tiết từng user nếu có ít hơn 10 users
      if (errorDetails.affectedUsers.length <= 10) {
        const userDetails = errorDetails.affectedUsers
          .map((user, index) => {
            return (
              `${index + 1}. **User ${user.telegramId}**\n` +
              `   - Threshold: ${user.threshold} USDT\n` +
              `   - Interval: ${user.intervalMinutes}min\n` +
              `   - Last Checked: ${user.lastCheckedAt ? new Date(user.lastCheckedAt).toLocaleString() : 'Never'}\n` +
              `   - Alert Count: ${user.alertCount}`
            );
          })
          .join('\n\n');

        embed.fields.push({
          name: 'User Details',
          value: userDetails,
          inline: false,
        });
      } else {
        embed.fields.push({
          name: 'User Details',
          value: `Too many users (${errorDetails.affectedUsers.length}). Check logs for full details.`,
          inline: false,
        });
      }

      const payload = {
        embeds: [embed],
      };

      await firstValueFrom(
        this.httpService.post(this.webhookUrl, payload, {
          headers: {
            'Content-Type': 'application/json',
          },
        }),
      );

      this.logger.log('Discord notification sent successfully');
    } catch (error) {
      this.logger.error('Failed to send Discord notification:', error);
    }
  }

  /**
   * Gửi thông báo API recovery
   */
  async sendApiRecoveryNotification(
    apiKey: string,
    recoveryTime: Date,
    affectedUsersCount: number,
  ): Promise<void> {
    try {
      if (!this.webhookUrl) {
        this.logger.warn(
          'Discord webhook URL not configured, skipping notification',
        );
        return;
      }

      const embed = {
        title: 'Etherscan API Recovery',
        color: 0x00ff00, // Green color
        fields: [
          {
            name: 'Working API Key',
            value: `\`${apiKey.substring(0, 8)}...\``,
            inline: true,
          },
          {
            name: 'Recovery Time',
            value: `<t:${Math.floor(recoveryTime.getTime() / 1000)}:F>`,
            inline: true,
          },
          {
            name: 'Affected Users',
            value: affectedUsersCount.toString(),
            inline: true,
          },
        ],
        footer: {
          text: 'Telegram Bot Monitoring System',
        },
        timestamp: recoveryTime.toISOString(),
      };

      const payload = {
        embeds: [embed],
      };

      await firstValueFrom(
        this.httpService.post(this.webhookUrl, payload, {
          headers: {
            'Content-Type': 'application/json',
          },
        }),
      );

      this.logger.log('Discord recovery notification sent successfully');
    } catch (error) {
      this.logger.error('Failed to send Discord recovery notification:', error);
    }
  }
}
