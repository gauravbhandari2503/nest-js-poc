import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import {
  CurrentCompany,
  CurrentUser,
  RequirePermissions,
} from '../../../common/auth/auth.decorators.js';
import type { AuthenticatedUser } from '../../../common/auth/authenticated-user.js';
import { Permission } from '../../../common/auth/permissions.js';
import { AdminApi } from '../../../common/auth/surfaces.js';
import { type VerifiedTicketDto, VerifyTicketDto } from '../dto/ticket.dto.js';
import { TicketVerificationService } from '../services/ticket-verification.service.js';

@AdminApi()
@Controller('v1/admin/tickets')
export class AdminTicketsController {
  constructor(private readonly verification: TicketVerificationService) {}

  /** Scans a ticket at the gate and marks it used. */
  @Post('verify')
  @HttpCode(200)
  @RequirePermissions(Permission.TicketVerify)
  verify(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentCompany() companyId: string,
    @Body() dto: VerifyTicketDto,
  ): Promise<VerifiedTicketDto> {
    return this.verification.verify(user, companyId, dto);
  }
}
