import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Ip,
  Param,
  Patch,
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
import { ListStaffQueryDto } from '../dto/list-staff-query.dto.js';
import type { RoleOptionDto, StaffDto } from '../dto/staff.dto.js';
import { UpdateStaffDto } from '../dto/update-staff.dto.js';
import { AdminStaffQueries } from '../queries/admin-staff.queries.js';
import { StaffManagementService } from '../services/staff-management.service.js';

const actorOf = (user: AuthenticatedUser) => ({ id: user.id, kind: user.kind });

@AdminApi()
@Controller('v1/admin/staff')
export class AdminStaffController {
  constructor(
    private readonly staff: StaffManagementService,
    private readonly queries: AdminStaffQueries,
  ) {}

  @Get()
  @RequirePermissions(Permission.StaffRead)
  list(
    @CurrentCompany() companyId: string,
    @Query() query: ListStaffQueryDto,
  ): Promise<Page<StaffDto>> {
    return this.queries.listStaff(companyId, query);
  }

  /** The roles this company can give when inviting or changing staff. */
  @Get('roles')
  @RequirePermissions(Permission.StaffRead)
  roles(@CurrentCompany() companyId: string): Promise<RoleOptionDto[]> {
    return this.queries.roles(companyId);
  }

  @Patch(':id')
  @HttpCode(204)
  @RequirePermissions(Permission.StaffManage)
  update(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentCompany() companyId: string,
    @Param('id', uuidParam) id: string,
    @Body() dto: UpdateStaffDto,
    @Ip() ip: string,
  ): Promise<void> {
    return this.staff.update(actorOf(user), companyId, id, dto, ip);
  }

  /** Deactivates the staff member (they keep their history; `POST …/reactivation` undoes it). */
  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions(Permission.StaffManage)
  deactivate(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentCompany() companyId: string,
    @Param('id', uuidParam) id: string,
    @Ip() ip: string,
  ): Promise<void> {
    return this.staff.deactivate(actorOf(user), companyId, id, ip);
  }

  @Post(':id/reactivation')
  @HttpCode(204)
  @RequirePermissions(Permission.StaffManage)
  reactivate(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentCompany() companyId: string,
    @Param('id', uuidParam) id: string,
    @Ip() ip: string,
  ): Promise<void> {
    return this.staff.reactivate(actorOf(user), companyId, id, ip);
  }
}
