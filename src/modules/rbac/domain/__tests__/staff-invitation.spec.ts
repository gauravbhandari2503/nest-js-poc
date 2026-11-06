import { invitationStatus } from '../staff-invitation.js';

describe('invitationStatus', () => {
  const now = new Date('2026-11-05T10:00:00Z');
  const at = (iso: string) => new Date(iso);

  it('is PENDING until it expires', () => {
    expect(
      invitationStatus(
        { acceptedAt: null, expiresAt: at('2026-11-05T10:00:01Z') },
        now,
      ),
    ).toBe('PENDING');
  });

  it('is EXPIRED at and after the expiry time', () => {
    expect(invitationStatus({ acceptedAt: null, expiresAt: now }, now)).toBe(
      'EXPIRED',
    );
  });

  it('is ACCEPTED once accepted, even past the expiry', () => {
    expect(
      invitationStatus(
        {
          acceptedAt: at('2026-11-04T10:00:00Z'),
          expiresAt: at('2026-11-04T11:00:00Z'),
        },
        now,
      ),
    ).toBe('ACCEPTED');
  });
});
