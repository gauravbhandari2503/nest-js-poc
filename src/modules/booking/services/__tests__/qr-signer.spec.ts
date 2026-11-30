import { ConfigService } from '@nestjs/config';
import { QrSigner } from '../qr-signer.js';

const signer = (secret?: string) =>
  new QrSigner(
    new ConfigService({
      TICKET_QR_SECRET: secret,
      JWT_ACCESS_SECRET: 'jwt-access-secret-jwt-access-secret-1',
    }) as never,
  );

describe('QrSigner', () => {
  const id = '0194a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';

  it('round-trips a ticket id', () => {
    const s = signer('x'.repeat(40));
    expect(s.verify(s.sign(id))).toBe(id);
  });

  it('rejects an edited id, an edited signature and junk', () => {
    const s = signer('x'.repeat(40));
    const [prefix, , mac] = s.sign(id).split('.');
    expect(
      s.verify(`${prefix}.${id.replace('0194', '0195')}.${mac}`),
    ).toBeNull();
    expect(s.verify(`${prefix}.${id}.${mac!.slice(0, -1)}A`)).toBeNull();
    expect(s.verify(`${s.sign(id)}.extra`)).toBeNull();
    for (const junk of ['', 'abc', 'BMT1.only-two', 'BMT2.a.b']) {
      expect(s.verify(junk)).toBeNull();
    }
  });

  it('does not accept a code signed with another secret', () => {
    expect(
      signer('y'.repeat(40)).verify(signer('x'.repeat(40)).sign(id)),
    ).toBeNull();
  });

  it('works with the derived secret when none is configured', () => {
    const s = signer();
    expect(s.verify(s.sign(id))).toBe(id);
  });
});
