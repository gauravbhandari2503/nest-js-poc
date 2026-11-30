import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CurrentUser } from '../../../common/auth/auth.decorators.js';
import type { AuthenticatedUser } from '../../../common/auth/authenticated-user.js';
import { ClientApi } from '../../../common/auth/surfaces.js';
import { DomainError } from '../../../common/errors/domain-error.js';
import { ErrorCode } from '../../../common/errors/error-codes.js';
import { uuidParam } from '../../../common/pipes/uuid-param.pipe.js';
import type { Page } from '../../../common/utils/pagination/index.js';
import type { Env } from '../../../config/env.validation.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import {
  ListPaymentsQueryDto,
  MockOutcomeDto,
  type PaymentDto,
  VerifyCheckoutDto,
} from '../dto/payment.dto.js';
import { MockPaymentGateway } from '../gateway/mock-payment-gateway.js';
import { ClientPaymentQueries } from '../queries/client-payment.queries.js';
import { PaymentWebhookService } from '../services/payment-webhook.service.js';

@ClientApi()
@Controller('v1/client/payments')
export class ClientPaymentsController {
  constructor(
    private readonly config: ConfigService<Env, true>,
    private readonly prisma: PrismaService,
    private readonly queries: ClientPaymentQueries,
    private readonly mock: MockPaymentGateway,
    private readonly webhooks: PaymentWebhookService,
  ) {}

  @Get()
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListPaymentsQueryDto,
  ): Promise<Page<PaymentDto>> {
    return this.queries.list(user.id, query);
  }

  /**
   * Call this from the checkout's success handler with what the gateway returned
   * (Razorpay: `razorpay_order_id`, `razorpay_payment_id`, `razorpay_signature`). A wrong
   * signature is a 422 and changes nothing. A good one settles the payment; the booking then
   * turns `CONFIRMED` within a moment, so keep polling `GET /v1/client/bookings/{id}`.
   */
  @Post(':id/verification')
  @HttpCode(200)
  async verify(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuidParam) id: string,
    @Body() dto: VerifyCheckoutDto,
  ): Promise<{ received: true }> {
    await this.webhooks.verifyCheckout(user.id, id, dto);
    return { received: true };
  }

  /**
   * Development only (`PAYMENT_PROVIDER=mock`): plays the part of the gateway for one of
   * the caller's payments. It builds a signed webhook and feeds it through the same inbox a
   * real gateway uses, so the app behaves exactly as it will in production. A `404` when a
   * real provider is configured.
   */
  @Post(':id/mock-outcome')
  @HttpCode(200)
  async mockOutcome(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuidParam) id: string,
    @Body() dto: MockOutcomeDto,
  ): Promise<{ received: true }> {
    if (this.config.get('PAYMENT_PROVIDER', { infer: true }) !== 'mock') {
      throw new DomainError(ErrorCode.NotFound, 'Not found');
    }
    const payment = await this.prisma.payment.findFirst({
      where: { id, customerId: user.id, provider: this.mock.name },
    });
    if (!payment)
      throw new DomainError(ErrorCode.NotFound, 'Payment not found');

    const event = this.mock.signedEvent({
      providerRef: payment.providerRef,
      amount: payment.amount,
      outcome: dto.outcome,
    });
    await this.webhooks.ingest({
      provider: this.mock.name,
      rawBody: event.rawBody,
      headers: {
        'x-signature': event.signature,
        'x-timestamp': event.timestamp,
      },
    });
    return { received: true };
  }
}
