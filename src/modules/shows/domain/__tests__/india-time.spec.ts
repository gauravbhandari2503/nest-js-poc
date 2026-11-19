import { istDateOf, istDayWindow } from '../india-time.js';

describe('istDayWindow', () => {
  it('is the 24 hours from 00:00 India time', () => {
    const w = istDayWindow('2026-12-25');
    expect(w?.from.toISOString()).toBe('2026-12-24T18:30:00.000Z');
    expect(w?.to.toISOString()).toBe('2026-12-25T18:30:00.000Z');
  });

  it('rejects text that is not a real calendar date', () => {
    expect(istDayWindow('2026-02-31')).toBeNull();
    expect(istDayWindow('2026-13-01')).toBeNull();
    expect(istDayWindow('25-12-2026')).toBeNull();
    expect(istDayWindow('2026-12-25T10:00')).toBeNull();
    expect(istDayWindow('')).toBeNull();
  });

  it('accepts a leap day only in a leap year', () => {
    expect(istDayWindow('2028-02-29')).not.toBeNull();
    expect(istDayWindow('2027-02-29')).toBeNull();
  });
});

describe('istDateOf', () => {
  it('rolls into the next day for the late-evening UTC hours', () => {
    expect(istDateOf(new Date('2026-12-24T18:29:59.000Z'))).toBe('2026-12-24');
    expect(istDateOf(new Date('2026-12-24T18:30:00.000Z'))).toBe('2026-12-25');
  });
});
