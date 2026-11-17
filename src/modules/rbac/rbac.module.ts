import { Global, Module } from '@nestjs/common';
import { PERMISSIONS_LOOKUP } from '../../common/auth/permissions-lookup.js';
import { AuditModule } from '../audit/index.js';
import { IdentityModule } from '../identity/index.js';
import { AdminStaffController } from './controllers/admin-staff.controller.js';
import { AdminStaffInvitationsController } from './controllers/admin-staff-invitations.controller.js';
import { AuthInvitationsController } from './controllers/auth-invitations.controller.js';
import { AuthMeController } from './controllers/auth-me.controller.js';
import { AdminStaffQueries } from './queries/admin-staff.queries.js';
import { MeQueries } from './queries/me.queries.js';
import { PermissionsSyncService } from './services/permissions-sync.service.js';
import { PermissionsService } from './services/permissions.service.js';
import { TheaterScopeService } from './services/theater-scope.service.js';
import { StaffInvitationService } from './services/staff-invitation.service.js';
import { StaffManagementService } from './services/staff-management.service.js';

/**
 * Global so the app-wide `PermissionsGuard` can resolve `PERMISSIONS_LOOKUP`, and so any
 * module that changes roles can inject `PermissionsService` to evict the cache.
 */
@Global()
@Module({
  imports: [AuditModule, IdentityModule],
  controllers: [
    AuthMeController,
    AuthInvitationsController,
    AdminStaffController,
    AdminStaffInvitationsController,
  ],
  providers: [
    MeQueries,
    AdminStaffQueries,
    StaffInvitationService,
    StaffManagementService,
    TheaterScopeService,
    PermissionsService,
    PermissionsSyncService,
    { provide: PERMISSIONS_LOOKUP, useExisting: PermissionsService },
  ],
  exports: [PermissionsService, TheaterScopeService, PERMISSIONS_LOOKUP],
})
export class RbacModule {}
