import {
  Body,
  Controller,
  Get,
  Ip,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { CurrentUser } from '../../../common/auth/auth.decorators.js';
import type { AuthenticatedUser } from '../../../common/auth/authenticated-user.js';
import { PlatformApi } from '../../../common/auth/surfaces.js';
import { uuidParam } from '../../../common/pipes/uuid-param.pipe.js';
import type { Page } from '../../../common/utils/pagination/index.js';
import {
  CreateMembershipPlanDto,
  ListMembershipPlansQueryDto,
  type MembershipPlanDto,
  UpdateMembershipPlanDto,
} from '../dto/membership-plan.dto.js';
import { PlatformMembershipQueries } from '../queries/platform-membership.queries.js';
import { MembershipPlanService } from '../services/membership-plan.service.js';

const actorOf = (user: AuthenticatedUser) => ({ id: user.id, kind: user.kind });

@PlatformApi()
@Controller('v1/platform/membership-plans')
export class PlatformMembershipPlansController {
  constructor(
    private readonly plans: MembershipPlanService,
    private readonly queries: PlatformMembershipQueries,
  ) {}

  @Post()
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateMembershipPlanDto,
    @Ip() ip: string,
  ): Promise<MembershipPlanDto> {
    return this.plans.create(actorOf(user), dto, ip);
  }

  @Get()
  list(
    @Query() query: ListMembershipPlansQueryDto,
  ): Promise<Page<MembershipPlanDto>> {
    return this.queries.plans(query);
  }

  @Get(':id')
  get(@Param('id', uuidParam) id: string): Promise<MembershipPlanDto> {
    return this.queries.plan(id);
  }

  /** Edits a template, or retires it with `isActive: false`. Plans are never deleted. */
  @Patch(':id')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuidParam) id: string,
    @Body() dto: UpdateMembershipPlanDto,
    @Ip() ip: string,
  ): Promise<MembershipPlanDto> {
    return this.plans.update(actorOf(user), id, dto, ip);
  }
}
