import {
  Body,
  Controller,
  Get,
  HttpCode,
  Ip,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import {
  CurrentCompany,
  CurrentUser,
  RequirePermissions,
} from '../../../common/auth/auth.decorators.js';
import type { AuthenticatedUser } from '../../../common/auth/authenticated-user.js';
import { Permission } from '../../../common/auth/permissions.js';
import { AdminApi } from '../../../common/auth/surfaces.js';
import { uuidParam } from '../../../common/pipes/uuid-param.pipe.js';
import type { Page } from '../../../common/utils/pagination/index.js';
import { InviteStaffDto } from '../dto/invite-staff.dto.js';
import { ListStaffInvitationsQueryDto } from '../dto/list-staff-query.dto.js';
import type { StaffInvitationDto } from '../dto/staff.dto.js';
import { AdminStaffQueries } from '../queries/admin-staff.queries.js';
import { StaffInvitationService } from '../services/staff-invitation.service.js';

const actorOf = (user: AuthenticatedUser) => ({ id: user.id, kind: user.kind });

@AdminApi()
@Controller('v1/admin/staff-invitations')
export class AdminStaffInvitationsController {
  constructor(
    private readonly invitations: StaffInvitationService,
    private readonly queries: AdminStaffQueries,
  ) {}

  @Get()
  @RequirePermissions(Permission.StaffRead)
  list(
    @CurrentCompany() companyId: string,
    @Query() query: ListStaffInvitationsQueryDto,
  ): Promise<Page<StaffInvitationDto>> {
    return this.queries.listInvitations(companyId, query);
  }

  /** Invites a person by email; they get a link to set a name and password. */
  @Post()
  @RequirePermissions(Permission.StaffManage)
  invite(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentCompany() companyId: string,
    @Body() dto: InviteStaffDto,
    @Ip() ip: string,
  ): Promise<{ id: string }> {
    return this.invitations.invite(actorOf(user), companyId, dto, ip);
  }

  /** A new email and link; the earlier link stops working. */
  @Post(':id/resend')
  @HttpCode(202)
  @RequirePermissions(Permission.StaffManage)
  resend(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentCompany() companyId: string,
    @Param('id', uuidParam) id: string,
    @Ip() ip: string,
  ): Promise<void> {
    return this.invitations.resend(actorOf(user), companyId, id, ip);
  }
}
