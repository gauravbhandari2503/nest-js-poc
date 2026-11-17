import {
  Body,
  Controller,
  Get,
  Ip,
  Param,
  Patch,
  Post,
  Put,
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
  type AdminMembershipPlanDto,
  ListAdminMembershipPlansQueryDto,
  RequestOptOutDto,
  SetOfferActiveDto,
  SetOfferPriceDto,
} from '../dto/membership-offer.dto.js';
import { AdminMembershipQueries } from '../queries/admin-membership.queries.js';
import { MembershipOfferService } from '../services/membership-offer.service.js';

const actorOf = (user: AuthenticatedUser) => ({ id: user.id, kind: user.kind });

@AdminApi()
@Controller('v1/admin/company/membership-offers')
export class AdminMembershipOffersController {
  constructor(
    private readonly offers: MembershipOfferService,
    private readonly queries: AdminMembershipQueries,
  ) {}

  /** The platform's plans with this company's offer and latest opt-out request on each. */
  @Get()
  @RequirePermissions(Permission.MembershipManage)
  list(
    @CurrentCompany() companyId: string,
    @Query() query: ListAdminMembershipPlansQueryDto,
  ): Promise<Page<AdminMembershipPlanDto>> {
    return this.queries.list(companyId, query);
  }

  @Get(':planId')
  @RequirePermissions(Permission.MembershipManage)
  get(
    @CurrentCompany() companyId: string,
    @Param('planId', uuidParam) planId: string,
  ): Promise<AdminMembershipPlanDto> {
    return this.queries.get(companyId, planId);
  }

  /** Opts in with the company's own price, or changes the price of an offer it already has. */
  @Put(':planId')
  @RequirePermissions(Permission.MembershipManage)
  setPrice(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentCompany() companyId: string,
    @Param('planId', uuidParam) planId: string,
    @Body() dto: SetOfferPriceDto,
    @Ip() ip: string,
  ): Promise<AdminMembershipPlanDto> {
    return this.offers.setPrice(
      actorOf(user),
      companyId,
      planId,
      dto.price,
      ip,
    );
  }

  /** Switches the offer on or off. Off stops new sales; existing members keep their benefits. */
  @Patch(':planId')
  @RequirePermissions(Permission.MembershipManage)
  setActive(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentCompany() companyId: string,
    @Param('planId', uuidParam) planId: string,
    @Body() dto: SetOfferActiveDto,
    @Ip() ip: string,
  ): Promise<AdminMembershipPlanDto> {
    return this.offers.setActive(
      actorOf(user),
      companyId,
      planId,
      dto.isActive,
      ip,
    );
  }

  /** Asks the super admin to let the company leave the plan. There is no way to leave without approval. */
  @Post(':planId/opt-out-requests')
  @RequirePermissions(Permission.MembershipManage)
  requestOptOut(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentCompany() companyId: string,
    @Param('planId', uuidParam) planId: string,
    @Body() dto: RequestOptOutDto,
    @Ip() ip: string,
  ): Promise<AdminMembershipPlanDto> {
    return this.offers.requestOptOut(actorOf(user), companyId, planId, dto, ip);
  }
}
