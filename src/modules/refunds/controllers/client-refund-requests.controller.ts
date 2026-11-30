import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { CurrentUser } from '../../../common/auth/auth.decorators.js';
import type { AuthenticatedUser } from '../../../common/auth/authenticated-user.js';
import { ClientApi } from '../../../common/auth/surfaces.js';
import { uuidParam } from '../../../common/pipes/uuid-param.pipe.js';
import type { Page } from '../../../common/utils/pagination/index.js';
import {
  CreateRefundRequestDto,
  ListClientRefundRequestsQueryDto,
  type RefundRequestDto,
} from '../dto/refund.dto.js';
import { ClientRefundQueries } from '../queries/client-refund.queries.js';
import { RefundRequestService } from '../services/refund-request.service.js';

@ClientApi()
@Controller('v1/client')
export class ClientRefundRequestsController {
  constructor(
    private readonly requests: RefundRequestService,
    private readonly queries: ClientRefundQueries,
  ) {}

  /** Ask to cancel a paid booking and get money back. Staff decide how much. */
  @Post('bookings/:id/refund-requests')
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuidParam) id: string,
    @Body() dto: CreateRefundRequestDto,
  ): Promise<RefundRequestDto> {
    return this.requests.create(user.id, id, dto);
  }

  @Get('refund-requests')
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListClientRefundRequestsQueryDto,
  ): Promise<Page<RefundRequestDto>> {
    return this.queries.list(user.id, query);
  }
}
