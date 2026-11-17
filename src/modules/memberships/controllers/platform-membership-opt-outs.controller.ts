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
import { CurrentUser } from '../../../common/auth/auth.decorators.js';
import type { AuthenticatedUser } from '../../../common/auth/authenticated-user.js';
import { PlatformApi } from '../../../common/auth/surfaces.js';
import { uuidParam } from '../../../common/pipes/uuid-param.pipe.js';
import type { Page } from '../../../common/utils/pagination/index.js';
import {
  DecideOptOutDto,
  ListOptOutRequestsQueryDto,
  type PlatformOptOutRequestDto,
} from '../dto/membership-opt-out.dto.js';
import { PlatformMembershipQueries } from '../queries/platform-membership.queries.js';
import { MembershipOptOutService } from '../services/membership-opt-out.service.js';

const actorOf = (user: AuthenticatedUser) => ({ id: user.id, kind: user.kind });

@PlatformApi()
@Controller('v1/platform/membership-opt-out-requests')
export class PlatformMembershipOptOutsController {
  constructor(
    private readonly optOuts: MembershipOptOutService,
    private readonly queries: PlatformMembershipQueries,
  ) {}

  @Get()
  list(
    @Query() query: ListOptOutRequestsQueryDto,
  ): Promise<Page<PlatformOptOutRequestDto>> {
    return this.queries.optOutRequests(query);
  }

  /** Lets the company leave the plan. Members who already bought keep their benefits until expiry. */
  @Post(':id/approval')
  @HttpCode(204)
  approve(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuidParam) id: string,
    @Body() dto: DecideOptOutDto,
    @Ip() ip: string,
  ): Promise<void> {
    return this.optOuts.approve(actorOf(user), id, dto, ip);
  }

  @Post(':id/rejection')
  @HttpCode(204)
  reject(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuidParam) id: string,
    @Body() dto: DecideOptOutDto,
    @Ip() ip: string,
  ): Promise<void> {
    return this.optOuts.reject(actorOf(user), id, dto, ip);
  }
}
