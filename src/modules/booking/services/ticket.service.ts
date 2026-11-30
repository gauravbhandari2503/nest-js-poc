import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../../generated/prisma/client.js';
import { QrSigner } from './qr-signer.js';

/** Issues the ticket of a confirmed booking: one per booking, its QR signed by the server. */
@Injectable()
export class TicketService {
  constructor(private readonly signer: QrSigner) {}

  async issue(tx: Pick<Prisma.TransactionClient, 'ticket'>, bookingId: string) {
    const id = randomUUID();
    return tx.ticket.create({
      data: { id, bookingId, qrPayload: this.signer.sign(id) },
    });
  }
}
