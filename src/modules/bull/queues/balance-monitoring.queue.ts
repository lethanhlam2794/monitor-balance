import { Process, Processor } from '@nestjs/bull';
import { Logger } from '@nestjs/common';
import type { Job } from 'bull';
import { BotService } from '../../bot-telegram/bot.service';
import { ConfigService } from '@nestjs/config';
import { ethers } from 'ethers';

export interface BalanceMonitoringJobData {
  telegramId: number;
  threshold: number;
  walletAddress: string;
  contractAddress: string;
  chainId: number;
  partnerName?: string;
}

@Processor('balance-monitoring')
export class BalanceMonitoringProcessor {
  private readonly logger = new Logger(BalanceMonitoringProcessor.name);
  private readonly provider: ethers.providers.JsonRpcProvider;
  private readonly USDT_ABI = [
    'function balanceOf(address) view returns (uint256)',
  ];

  constructor(
    private botService: BotService,
    private configService: ConfigService,
  ) {
    const RPC = 'https://bsc-dataseed.bnbchain.org';
    this.provider = new ethers.providers.JsonRpcProvider(RPC);
  }

  @Process('check-balance')
  async handleBalanceCheck(job: Job<BalanceMonitoringJobData>) {
    const {
      telegramId,
      threshold,
      walletAddress,
      contractAddress,
      chainId,
      partnerName,
    } = job.data;

    this.logger.log(`Processing balance check for user ${telegramId}`);

    try {
      // Sử dụng ethers.js cho tất cả
      const balanceInfo = await this.getBalanceWithEthers(
        walletAddress,
        contractAddress,
      );

      if (balanceInfo) {
        const balance = parseFloat(balanceInfo.balanceFormatted);

        if (balance < threshold) {
          // Gửi alert
          const alertMessage = this.buildBalanceAlertMessage(
            walletAddress,
            balanceInfo.symbol,
            balanceInfo.balanceFormatted,
            threshold,
            partnerName,
          );

          await this.botService.sendMessage(telegramId, alertMessage);
          this.logger.warn(
            `Alert sent to user ${telegramId}: Balance (${balanceInfo.balanceFormatted}) below threshold (${threshold})`,
          );
        } else {
          this.logger.log(
            `Balance for user ${telegramId} is ${balanceInfo.balanceFormatted}, which is above threshold ${threshold}. No alert sent.`,
          );
        }
      } else {
        this.logger.warn(
          `Failed to fetch balance for user ${telegramId} - API may be temporarily unavailable`,
        );
      }
    } catch (error) {
      this.logger.error(
        `Error processing balance check for user ${telegramId}:`,
        error,
      );
      throw error; // Re-throw để Bull có thể retry
    }
  }

  /**
   * Lấy balance bằng ethers.js trực tiếp từ blockchain
   */
  private async getBalanceWithEthers(
    walletAddress: string,
    contractAddress: string,
  ): Promise<any> {
    try {
      const usdtContract = new ethers.Contract(
        contractAddress,
        this.USDT_ABI,
        this.provider,
      );

      const rawBalance = await usdtContract.balanceOf(walletAddress);
      const balanceFormatted = ethers.utils.formatUnits(rawBalance, 18);

      return {
        address: walletAddress,
        contractAddress,
        balance: rawBalance.toString(),
        balanceFormatted,
        symbol: 'USDT',
        decimals: 18,
      };
    } catch (error) {
      this.logger.error(
        `Error fetching balance with ethers for ${walletAddress}:`,
        error,
      );
      return null;
    }
  }

  private buildBalanceAlertMessage(
    walletAddress: string,
    symbol: string,
    balance: string,
    threshold: number,
    partnerName?: string,
  ): string {
    const title = partnerName
      ? ` Cảnh báo ${partnerName}!`
      : ' Cảnh báo Buy Card!';
    return `**${title}**

**Địa chỉ ví:** \`${walletAddress}\`
**Số dư hiện tại:** ${balance} ${symbol}
**Ngưỡng cảnh báo:** ${threshold} ${symbol}

Số dư đã xuống dưới ngưỡng đã đặt.`;
  }
}
