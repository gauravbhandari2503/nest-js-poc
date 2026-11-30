import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/env.validation.js';
import { ClientPaymentsController } from './controllers/client-payments.controller.js';
import { WebhooksPaymentsController } from './controllers/webhooks-payments.controller.js';
import { MockPaymentGateway } from './gateway/mock-payment-gateway.js';
import { PaymentGateway } from './gateway/payment-gateway.js';
import { RazorpayGateway } from './gateway/razorpay-gateway.js';
import { PublicPaymentConfigController } from './controllers/public-payment-config.controller.js';
import { ClientPaymentQueries } from './queries/client-payment.queries.js';
import { PaymentWebhookService } from './services/payment-webhook.service.js';
import { PaymentService } from './services/payment.service.js';

@Module({
  controllers: [
    ClientPaymentsController,
    WebhooksPaymentsController,
    PublicPaymentConfigController,
  ],
  providers: [
    MockPaymentGateway,
    RazorpayGateway,
    {
      provide: PaymentGateway,
      inject: [ConfigService, MockPaymentGateway, RazorpayGateway],
      useFactory: (
        config: ConfigService<Env, true>,
        mock: MockPaymentGateway,
        razorpay: RazorpayGateway,
      ) =>
        config.get('PAYMENT_PROVIDER', { infer: true }) === 'razorpay'
          ? razorpay
          : mock,
    },
    PaymentService,
    PaymentWebhookService,
    ClientPaymentQueries,
  ],
  exports: [PaymentService, PaymentGateway],
})
export class PaymentsModule {}
