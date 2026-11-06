import type { InvitationStatus } from '../domain/staff-invitation.js';

export class RoleOptionDto {
  id: string;
  name: string;
  /** True for the roles every company shares. */
  isSystem: boolean;
}

export class StaffRoleDto {
  id: string;
  name: string;
}

export class StaffDto {
  /** The staff record id: the one used in `/staff/{id}`. */
  id: string;
  userId: string;
  email: string;
  fullName: string;
  phone: string | null;
  employeeId: string;
  isOwner: boolean;
  /** `INVITED` cannot occur here: an invitation becomes staff only when accepted. */
  status: 'ACTIVE' | 'DEACTIVATED';
  role: StaffRoleDto;
  theaterIds: string[];
  createdAt: Date;
}

export class StaffInvitationDto {
  id: string;
  email: string;
  employeeId: string | null;
  role: StaffRoleDto;
  theaterIds: string[];
  status: InvitationStatus;
  expiresAt: Date;
  acceptedAt: Date | null;
  invitedBy: string;
  createdAt: Date;
}
