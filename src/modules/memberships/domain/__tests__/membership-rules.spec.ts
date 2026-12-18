import {
  isInForce,
  isPurchaseInProgress,
  membershipEnd,
  membershipInvoiceNumber,
  membershipLedgerLines,
  membershipView,
  PENDING_WINDOW_MINUTES,
} from '../membership-rules.js';

describe('membership rules', () => {
  const start = new Date('2030-01-01T00:00:00.000Z');
  const end = membershipEnd(start, 365);

  it('ends durationDays after it starts', () => {
    expect(membershipEnd(start, 30).toISOString()).toBe(
      '2030-01-31T00:00:00.000Z',
    );
    expect(end.toISOString()).toBe('2031-01-01T00:00:00.000Z');
  });

  describe('in force', () => {
    const active = { status: 'ACTIVE' as const, startsAt: start, endsAt: end };

    it('gives its discount from the start up to, not including, the end', () => {
      expect(isInForce(active, start)).toBe(true);
      expect(isInForce(active, new Date(end.getTime() - 1))).toBe(true);
      expect(isInForce(active, end)).toBe(false);
      expect(isInForce(active, new Date(start.getTime() - 1))).toBe(false);
    });

    it('never for a membership that is not paid', () => {
      expect(isInForce({ ...active, status: 'PENDING' }, start)).toBe(false);
      expect(isInForce({ ...active, status: 'FAILED' }, start)).toBe(false);
      expect(
        isInForce({ status: 'ACTIVE', startsAt: null, endsAt: null }, start),
      ).toBe(false);
    });
  });

  it('shows an active membership past its end as expired, and nothing else changes', () => {
    const m = { status: 'ACTIVE' as const, startsAt: start, endsAt: end };
    expect(membershipView(m, start)).toBe('ACTIVE');
    expect(membershipView(m, end)).toBe('EXPIRED');
    expect(membershipView({ ...m, status: 'PENDING' }, end)).toBe('PENDING');
    expect(membershipView({ ...m, status: 'FAILED' }, end)).toBe('FAILED');
  });

  it('counts an unpaid purchase as in progress for the pending window only', () => {
    const created = new Date('2030-01-01T10:00:00.000Z');
    const at = (minutes: number) =>
      new Date(created.getTime() + minutes * 60_000);
    const pending = { status: 'PENDING' as const, createdAt: created };
    expect(isPurchaseInProgress(pending, at(PENDING_WINDOW_MINUTES - 1))).toBe(
      true,
    );
    expect(isPurchaseInProgress(pending, at(PENDING_WINDOW_MINUTES))).toBe(
      false,
    );
    expect(isPurchaseInProgress({ ...pending, status: 'FAILED' }, at(1))).toBe(
      false,
    );
  });

  it('makes a stable invoice number from the membership id', () => {
    const id = '0194a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
    expect(membershipInvoiceNumber(id)).toBe('INV-M-1D2E3F4A5B');
    expect(membershipInvoiceNumber(id)).toBe(membershipInvoiceNumber(id));
  });

  describe('who gets what from a sale', () => {
    it('follows the spec example: Rs 1,000 at 10% leaves the platform Rs 100 and the company Rs 900 (tax passes through)', () => {
      const lines = membershipLedgerLines(100000, 18000, 1000);
      expect(lines).toEqual([
        {
          account: 'COMPANY_PAYABLE',
          entryType: 'MEMBERSHIP_PAYOUT',
          amount: 100000 + 18000 - 10000,
        },
        {
          account: 'PLATFORM_INCOME',
          entryType: 'MEMBERSHIP_COMMISSION',
          amount: 10000,
        },
      ]);
    });

    it('always adds up to what the customer paid, and leaves out zeros', () => {
      for (const [price, tax, bps] of [
        [99999, 17999, 1234],
        [1, 0, 5000],
        [500, 90, 0],
        [500, 90, 10000],
      ] as const) {
        const lines = membershipLedgerLines(price, tax, bps);
        expect(lines.reduce((n, l) => n + l.amount, 0)).toBe(price + tax);
        for (const line of lines) expect(line.amount).toBeGreaterThan(0);
      }
      expect(membershipLedgerLines(0, 0, 1000)).toEqual([]);
      expect(membershipLedgerLines(500, 90, 0).map((l) => l.entryType)).toEqual(
        ['MEMBERSHIP_PAYOUT'],
      );
    });
  });
});
