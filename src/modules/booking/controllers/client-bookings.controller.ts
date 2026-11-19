import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { CurrentUser } from '../../../common/auth/auth.decorators.js';
import type { AuthenticatedUser } from '../../../common/auth/authenticated-user.js';
import { ClientApi } from '../../../common/auth/surfaces.js';
import { Idempotent } from '../../../common/interceptors/idempotency.interceptor.js';
import { uuidParam } from '../../../common/pipes/uuid-param.pipe.js';
import type { Page } from '../../../common/utils/pagination/index.js';
import {
  type BookingDto,
  CreateBookingDto,
  ListBookingsQueryDto,
} from '../dto/booking.dto.js';
import { ClientBookingQueries } from '../queries/client-booking.queries.js';
import { BookingCancellationService } from '../services/booking-cancellation.service.js';
import { BookingCheckoutService } from '../services/booking-checkout.service.js';

@ClientApi()
@Controller('v1/client/bookings')
export class ClientBookingsController {
  constructor(
    private readonly checkout: BookingCheckoutService,
    private readonly cancellation: BookingCancellationService,
    private readonly queries: ClientBookingQueries,
  ) {}

  /** Holds the seats for 10 minutes. Needs an `Idempotency-Key` header. */
  @Post()
  @Idempotent()
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateBookingDto,
  ): Promise<BookingDto> {
    return this.checkout.create(user.id, dto);
  }

  @Get()
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListBookingsQueryDto,
  ): Promise<Page<BookingDto>> {
    return this.queries.list(user.id, query);
  }

  @Get(':id')
  get(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuidParam) id: string,
  ): Promise<BookingDto> {
    return this.queries.get(user.id, id);
  }

  /** Gives up an unpaid booking and frees its seats at once. */
  @Post(':id/cancellation')
  @HttpCode(200)
  cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuidParam) id: string,
  ): Promise<BookingDto> {
    return this.cancellation.abandon(user.id, id);
  }
}
