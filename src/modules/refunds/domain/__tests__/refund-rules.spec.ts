import {
  approvalAmountProblem,
  canTransition,
  refundable,
  refundBlocker,
  refundDeadline,
} from '../refund-rules.js';

describe('refund rules', () => {
  const now = new Date('2030-01-01T10:00:00.000Z');
  const ok = {
    bookingStatus: 'CONFIRMED',
    ticketStatus: 'ISSUED',
    paidAmount: 1000,
    showStartsAt: new Date('2030-01-01T15:00:00.000Z'), // 5 hours away
    cutoffHours: 4,
    now,
  };

  describe('state machine', () => {
    it('allows only requested to decided, and approved to refunded', () => {
      expect(canTransition('REQUESTED', 'APPROVED')).toBe(true);
      expect(canTransition('REQUESTED', 'REJECTED')).toBe(true);
      expect(canTransition('APPROVED', 'REFUNDED')).toBe(true);
      for (const [from, to] of [
        ['REQUESTED', 'REFUNDED'],
        ['REJECTED', 'APPROVED'],
        ['REJECTED', 'REQUESTED'],
        ['REFUNDED', 'APPROVED'],
        ['APPROVED', 'REJECTED'],
        ['APPROVED', 'REQUESTED'],
      ] as const) {
        expect(canTransition(from, to)).toBe(false);
      }
    });
  });

  describe('refundBlocker', () => {
    it('lets a paid booking for an upcoming show be refunded', () => {
      expect(refundBlocker(ok)).toBeNull();
    });

    it('refuses anything not confirmed, nothing paid, a late request or a used ticket', () => {
      for (const status of ['PENDING', 'EXPIRED', 'CANCELLED', 'COMPLETED']) {
        expect(refundBlocker({ ...ok, bookingStatus: status })).toMatch(
          /confirmed/,
        );
      }
      expect(refundBlocker({ ...ok, paidAmount: 0 })).toMatch(
        /Nothing was paid/,
      );
      expect(
        refundBlocker({
          ...ok,
          showStartsAt: new Date('2030-01-01T13:00:00.000Z'), // 3 hours away
        }),
      ).toMatch(/up to 4 hours before/);
      expect(refundBlocker({ ...ok, ticketStatus: 'USED' })).toMatch(/used/);
    });

    it('allows a request up to exactly the cutoff, and not a moment later', () => {
      const exactly = new Date(now.getTime() + 4 * 3_600_000);
      expect(refundBlocker({ ...ok, showStartsAt: exactly })).toBeNull();
      expect(
        refundBlocker({ ...ok, showStartsAt: new Date(exactly.getTime() - 1) }),
      ).toMatch(/hours before/);
    });

    it('puts the deadline the configured number of hours before the show', () => {
      const start = new Date('2030-01-01T15:00:00.000Z');
      expect(refundDeadline(start, 4).toISOString()).toBe(
        '2030-01-01T11:00:00.000Z',
      );
      expect(refundDeadline(start, 0).getTime()).toBe(start.getTime());
    });

    it('follows the configured cutoff', () => {
      const showStartsAt = new Date('2030-01-01T13:00:00.000Z'); // 3 hours away
      expect(refundBlocker({ ...ok, showStartsAt, cutoffHours: 2 })).toBeNull();
      expect(refundBlocker({ ...ok, showStartsAt, cutoffHours: 0 })).toBeNull();
      expect(refundBlocker({ ...ok, showStartsAt, cutoffHours: 6 })).toMatch(
        /6 hours/,
      );
    });
  });

  describe('amounts', () => {
    it('never goes below zero', () => {
      expect(refundable(1000, 400)).toBe(600);
      expect(refundable(1000, 1000)).toBe(0);
      expect(refundable(1000, 1200)).toBe(0);
    });

    it('accepts 1 paise up to the refundable amount and nothing outside it', () => {
      expect(approvalAmountProblem(1, 1000, 0)).toBeNull();
      expect(approvalAmountProblem(1000, 1000, 0)).toBeNull();
      expect(approvalAmountProblem(600, 1000, 400)).toBeNull();
      expect(approvalAmountProblem(601, 1000, 400)).toBe('exceeds-paid');
      expect(approvalAmountProblem(0, 1000, 0)).toBe('too-small');
      expect(approvalAmountProblem(-5, 1000, 0)).toBe('too-small');
      expect(approvalAmountProblem(10.5, 1000, 0)).toBe('too-small');
    });
  });
});
