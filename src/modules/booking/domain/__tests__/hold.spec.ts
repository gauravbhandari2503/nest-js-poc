import {
  effectiveStatus,
  holdExpiry,
  isHoldLive,
  newBookingReference,
} from '../hold.js';

describe('hold', () => {
  const now = new Date('2030-01-01T10:00:00.000Z');

  it('expires after the configured minutes', () => {
    expect(holdExpiry(now, 10).toISOString()).toBe('2030-01-01T10:10:00.000Z');
  });

  it('is over exactly at the deadline', () => {
    const until = holdExpiry(now, 10);
    expect(isHoldLive(until, new Date(until.getTime() - 1))).toBe(true);
    expect(isHoldLive(until, until)).toBe(false);
  });

  it('shows a pending booking past its deadline as expired, and nothing else', () => {
    const past = new Date(now.getTime() - 1);
    expect(effectiveStatus('PENDING', past, now)).toBe('EXPIRED');
    expect(effectiveStatus('PENDING', holdExpiry(now, 1), now)).toBe('PENDING');
    expect(effectiveStatus('CONFIRMED', past, now)).toBe('CONFIRMED');
  });

  it('makes readable, distinct references', () => {
    const refs = new Set(Array.from({ length: 200 }, newBookingReference));
    expect(refs.size).toBe(200);
    for (const ref of refs) expect(ref).toMatch(/^BMT-[A-HJ-NP-Z2-9]{8}$/);
  });
});
