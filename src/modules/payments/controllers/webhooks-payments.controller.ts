import {
  Controller,
  HttpCode,
  Param,
  Post,
  Req,
  type RawBodyRequest,
} from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request } from 'express';
import { WebhookApi } from '../../../common/auth/surfaces.js';
import { PaymentWebhookService } from '../services/payment-webhook.service.js';

/** Called by the gateway: no login, authenticated by the signature, never throttled. */
@WebhookApi()
@SkipThrottle()
@Controller('v1/webhooks/payments')
export class WebhooksPaymentsController {
  constructor(private readonly webhooks: PaymentWebhookService) {}

  /** Always 200 once the event is stored (also for a repeat), so the gateway stops retrying. */
  @Post(':provider')
  @HttpCode(200)
  async receive(
    @Param('provider') provider: string,
    @Req() req: RawBodyRequest<Request>,
  ): Promise<{ received: true }> {
    await this.webhooks.ingest({
      provider,
      rawBody: req.rawBody,
      headers: Object.fromEntries(
        Object.entries(req.headers).map(([k, v]) => [
          k.toLowerCase(),
          Array.isArray(v) ? v[0] : v,
        ]),
      ),
    });
    return { received: true };
  }
}
