import { createHmac, timingSafeEqual } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../../config/env.validation.js';

const PREFIX = 'BMT1';

/**
 * Signs the text inside a ticket's QR code so it cannot be forged or edited: the ticket id
 * plus an HMAC only the server can make. The scanner sends the text back; nothing in it
 * is trusted until the signature checks out.
 */
@Injectable()
export class QrSigner {
  private readonly secret: string;

  constructor(config: ConfigService<Env, true>) {
    this.secret =
      config.get('TICKET_QR_SECRET', { infer: true }) ??
      createHmac('sha256', config.get('JWT_ACCESS_SECRET', { infer: true }))
        .update('ticket-qr')
        .digest('hex');
  }

  private mac(ticketId: string): string {
    return createHmac('sha256', this.secret)
      .update(`ticket:${ticketId}`)
      .digest('base64url');
  }

  sign(ticketId: string): string {
    return `${PREFIX}.${ticketId}.${this.mac(ticketId)}`;
  }

  /** The ticket id if the text is genuine, otherwise null. */
  verify(payload: string): string | null {
    const [prefix, ticketId, mac, extra] = payload.split('.');
    if (prefix !== PREFIX || !ticketId || !mac || extra !== undefined) {
      return null;
    }
    const expected = Buffer.from(this.mac(ticketId));
    const given = Buffer.from(mac);
    return given.length === expected.length && timingSafeEqual(given, expected)
      ? ticketId
      : null;
  }
}
