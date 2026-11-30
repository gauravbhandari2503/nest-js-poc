import { Controller, Get, Param } from '@nestjs/common';
import { CurrentUser } from '../../../common/auth/auth.decorators.js';
import type { AuthenticatedUser } from '../../../common/auth/authenticated-user.js';
import { ClientApi } from '../../../common/auth/surfaces.js';
import { uuidParam } from '../../../common/pipes/uuid-param.pipe.js';
import type { InvoiceDto, TicketDto } from '../dto/ticket.dto.js';
import { ClientTicketQueries } from '../queries/client-ticket.queries.js';

@ClientApi()
@Controller('v1/client/bookings')
export class ClientTicketsController {
  constructor(private readonly queries: ClientTicketQueries) {}

  /** The ticket with its signed QR text. Exists only once the booking is paid. */
  @Get(':id/ticket')
  ticket(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuidParam) id: string,
  ): Promise<TicketDto> {
    return this.queries.ticket(user.id, id);
  }

  @Get(':id/invoice')
  invoice(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuidParam) id: string,
  ): Promise<InvoiceDto> {
    return this.queries.invoice(user.id, id);
  }
}
