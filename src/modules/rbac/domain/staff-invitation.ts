export const INVITATION_TTL_MS = 72 * 3_600_000;

export type InvitationStatus = 'PENDING' | 'ACCEPTED' | 'EXPIRED';

/** What an invitation is right now: accepted, past its expiry, or still waiting for the invitee. */
export function invitationStatus(
  invitation: { acceptedAt: Date | null; expiresAt: Date },
  now: Date = new Date(),
): InvitationStatus {
  if (invitation.acceptedAt) return 'ACCEPTED';
  return invitation.expiresAt > now ? 'PENDING' : 'EXPIRED';
}
