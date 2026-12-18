import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { CurrentUser } from '../../../common/auth/auth.decorators.js';
import type { AuthenticatedUser } from '../../../common/auth/authenticated-user.js';
import { ClientApi } from '../../../common/auth/surfaces.js';
import { Idempotent } from '../../../common/interceptors/idempotency.interceptor.js';
import { uuidParam } from '../../../common/pipes/uuid-param.pipe.js';
import type { Page } from '../../../common/utils/pagination/index.js';
import {
  type CustomerMembershipDto,
  ListMyMembershipsQueryDto,
  type MembershipInvoiceDto,
  PurchaseMembershipDto,
} from '../dto/customer-membership.dto.js';
import { ClientMembershipQueries } from '../queries/client-membership.queries.js';
import { MembershipPurchaseService } from '../services/membership-purchase.service.js';

@ClientApi()
@Controller('v1/client/memberships')
export class ClientMembershipsController {
  constructor(
    private readonly purchases: MembershipPurchaseService,
    private readonly queries: ClientMembershipQueries,
  ) {}

  /** Buys a plan. Needs an `Idempotency-Key` header. Pay the returned `payment`; the membership turns active when it settles. */
  @Post()
  @Idempotent()
  buy(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: PurchaseMembershipDto,
  ): Promise<CustomerMembershipDto> {
    return this.purchases.purchase(user.id, dto.offerId);
  }

  @Get()
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListMyMembershipsQueryDto,
  ): Promise<Page<CustomerMembershipDto>> {
    return this.queries.list(user.id, query);
  }

  @Get(':id')
  get(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuidParam) id: string,
  ): Promise<CustomerMembershipDto> {
    return this.queries.get(user.id, id);
  }

  @Get(':id/invoice')
  invoice(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuidParam) id: string,
  ): Promise<MembershipInvoiceDto> {
    return this.queries.invoice(user.id, id);
  }
}
