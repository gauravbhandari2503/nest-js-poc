import { Injectable, Logger } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain-error.js';
import { ErrorCode } from '../../../common/errors/error-codes.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import type { PaymentOrderDto } from '../dto/payment.dto.js';
import { PaymentGateway } from '../gateway/payment-gateway.js';

type Db = Pick<Prisma.TransactionClient, 'payment'>;

/** Creates payment records. Only a verified webhook changes one afterwards. */
@Injectable()
export class PaymentService {
  private readonly logger = new Logger(PaymentService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: PaymentGateway,
  ) {}

  /**
   * Opens a gateway order for a booking and records the payment as `INITIATED`. A gateway
   * that cannot be reached is a `502`; the caller then lets go of whatever it was holding.
   */
  async initiateForBooking(
    input: {
      bookingId: string;
      customerId: string;
      amount: number;
      receipt: string;
    },
    db: Db = this.prisma,
  ): Promise<PaymentOrderDto> {
    return this.initiate({ kind: 'BOOKING', ...input }, db);
  }

  /** The same for buying a membership: the order is for the plan's price plus tax. */
  async initiateForMembership(
    input: {
      customerMembershipId: string;
      customerId: string;
      amount: number;
      receipt: string;
    },
    db: Db = this.prisma,
  ): Promise<PaymentOrderDto> {
    return this.initiate({ kind: 'MEMBERSHIP', ...input }, db);
  }

  private async initiate(
    input: {
      kind: 'BOOKING' | 'MEMBERSHIP';
      bookingId?: string;
      customerMembershipId?: string;
      customerId: string;
      amount: number;
      receipt: string;
    },
    db: Db,
  ): Promise<PaymentOrderDto> {
    let order;
    try {
      order = await this.gateway.createOrder({
        amount: input.amount,
        currency: 'INR',
        receipt: input.receipt,
      });
    } catch (error) {
      this.logger.error(`Gateway order failed: ${String(error)}`);
      throw new DomainError(
        ErrorCode.PaymentProviderUnavailable,
        'The payment provider is not reachable right now. Please try again.',
      );
    }
    const payment = await db.payment.create({
      data: {
        kind: input.kind,
        bookingId: input.bookingId,
        customerMembershipId: input.customerMembershipId,
        customerId: input.customerId,
        amount: input.amount,
        currency: 'INR',
        provider: this.gateway.name,
        providerRef: order.providerRef,
      },
    });
    return {
      id: payment.id,
      provider: payment.provider,
      orderId: payment.providerRef,
      amount: payment.amount,
      currency: payment.currency,
    };
  }
}
