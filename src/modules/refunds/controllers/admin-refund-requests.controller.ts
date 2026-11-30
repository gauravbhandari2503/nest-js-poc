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
import {
  type AdminRefundRequestDto,
  ApproveRefundDto,
  ListAdminRefundRequestsQueryDto,
  RejectRefundDto,
} from '../dto/refund.dto.js';
import { AdminRefundQueries } from '../queries/admin-refund.queries.js';
import { RefundRequestService } from '../services/refund-request.service.js';

const actorOf = (user: AuthenticatedUser) => ({ id: user.id, kind: user.kind });

@AdminApi()
@Controller('v1/admin/refund-requests')
export class AdminRefundRequestsController {
  constructor(
    private readonly requests: RefundRequestService,
    private readonly queries: AdminRefundQueries,
  ) {}

  /** Requests waiting for a decision (default), oldest first; `?status=` for the others. */
  @Get()
  @RequirePermissions(Permission.RefundReview)
  list(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentCompany() companyId: string,
    @Query() query: ListAdminRefundRequestsQueryDto,
  ): Promise<Page<AdminRefundRequestDto>> {
    return this.queries.list(actorOf(user), companyId, query);
  }

  /**
   * Approve with the amount to send back. This also cancels the booking, voids its ticket
   * and frees the seats; the money follows through the gateway.
   */
  @Post(':id/approval')
  @HttpCode(200)
  @RequirePermissions(Permission.RefundReview)
  approve(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentCompany() companyId: string,
    @Param('id', uuidParam) id: string,
    @Body() dto: ApproveRefundDto,
    @Ip() ip: string,
  ): Promise<AdminRefundRequestDto> {
    return this.requests.approve(actorOf(user), companyId, id, dto, ip);
  }

  @Post(':id/rejection')
  @HttpCode(200)
  @RequirePermissions(Permission.RefundReview)
  reject(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentCompany() companyId: string,
    @Param('id', uuidParam) id: string,
    @Body() dto: RejectRefundDto,
    @Ip() ip: string,
  ): Promise<AdminRefundRequestDto> {
    return this.requests.reject(actorOf(user), companyId, id, dto, ip);
  }
}
