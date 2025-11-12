import {
  Controller,
  Post,
  Body,
  HttpCode,
  HttpStatus,
  Logger,
  Headers,
  Query,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import { WebhookService } from './webhook.service';
import { WebhookEventDto } from './dto/webhook-event.dto';

/**
 * Webhook Controller
 * Nhận webhook từ các đối tác
 */
@Controller('webhook')
export class WebhookController {
  private readonly logger = new Logger(WebhookController.name);

  constructor(private readonly webhookService: WebhookService) {}

  /**
   * Endpoint nhận webhook từ đối tác
   * POST /webhook
   *
   * Có thể nhận query param ?partner=partnerName để xác định đối tác
   * Hoặc tự động detect từ orgId trong body
   *
   * Body có thể flexible để nhận nhiều format khác nhau từ các đối tác
   */
  @Post()
  @HttpCode(HttpStatus.OK)
  @UsePipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: false }),
  )
  async receiveWebhook(
    @Body() body: WebhookEventDto,
    @Headers() headers: Record<string, string>,
    @Query('partner') partner?: string,
  ): Promise<{ success: boolean; message: string; eventId?: string }> {
    try {
      this.logger.log(
        `Received webhook: ${JSON.stringify({ partner, entityId: body.entityId, status: body.status })}`,
      );

      // Xử lý webhook
      const result = await this.webhookService.processWebhook(
        body,
        headers,
        partner,
      );

      return {
        success: true,
        message: 'Webhook received and processed successfully',
        eventId: result.eventId,
      };
    } catch (error) {
      this.logger.error('Error processing webhook:', error);
      return {
        success: false,
        message: error.message || 'Failed to process webhook',
      };
    }
  }

  /**
   * Health check endpoint
   */
  @Post('health')
  @HttpCode(HttpStatus.OK)
  healthCheck(): { status: string; timestamp: string } {
    return {
      status: 'ok',
      timestamp: new Date().toISOString(),
    };
  }

  /**
   * Mock data endpoint để test
   * POST /webhook/mock
   */
  @Post('mock')
  @HttpCode(HttpStatus.OK)
  async mockWebhook(
    @Query('status') status: string = 'initiated',
  ): Promise<{ success: boolean; message: string; data: any }> {
    const mockData = {
      entityId: `OR-${Date.now()}`,
      entityType: 'order',
      orgId: 'OG-231207102120',
      eventId: `EV-${Date.now()}`,
      order: {
        orderId: `OR-${Date.now()}`,
        type: 'payout',
        fiatTicker: 'EUR',
        cryptoTicker: '',
        cryptoNetwork: '',
        fiatAmount: status === 'fund_settled' ? 100 : 0,
        paymentType: 'sepa_bank',
        txnHash: '',
        walletAddress: '',
        destinationWalletAddress: '',
        createdAt: new Date().toISOString(),
        customerOrderId: '',
        failureCode: status === 'fund_failed' ? 'FAILED' : '',
        failureMessage: status === 'fund_failed' ? 'Payment failed' : '',
      },
      partnerContext: {
        testfield1: '1234',
        testfield2: '5678',
      },
      status: status,
      user: {
        userId: 'UX-240625104122',
        firstName: 'test',
        lastName: 'user',
        country: 'DE',
        createdAt: new Date().toISOString(),
      },
    };

    try {
      const result = await this.webhookService.processWebhook(
        mockData as any,
        {},
      );

      return {
        success: true,
        message: `Mock webhook sent with status: ${status}`,
        data: mockData,
      };
    } catch (error) {
      return {
        success: false,
        message: error.message || 'Failed to process mock webhook',
        data: mockData,
      };
    }
  }
}
