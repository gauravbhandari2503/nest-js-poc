import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../../generated/prisma/client.js';

/**
 * Invoices are mocked: a numbered record that the booking was paid. The number is derived
 * from the booking reference (`BMT-K7Q2XM4D` becomes `INV-K7Q2XM4D`), so it is unique and a
 * replayed confirmation can never make a second one.
 */
@Injectable()
export class InvoiceService {
  async issue(
    tx: Pick<Prisma.TransactionClient, 'invoice'>,
    booking: { id: string; reference: string },
  ) {
    return tx.invoice.upsert({
      where: { number: invoiceNumber(booking.reference) },
      update: {},
      create: {
        number: invoiceNumber(booking.reference),
        bookingId: booking.id,
      },
    });
  }
}

export const invoiceNumber = (reference: string): string =>
  `INV-${reference.replace(/^BMT-/, '')}`;
