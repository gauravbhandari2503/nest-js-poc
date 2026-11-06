import { Body, Controller, HttpCode, Ip, Param, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AuthApi } from '../../../common/auth/surfaces.js';
import { AcceptInvitationDto } from '../dto/accept-invitation.dto.js';
import { StaffInvitationService } from '../services/staff-invitation.service.js';

@AuthApi()
@Throttle({ default: { limit: 5, ttl: 60_000 } })
@Controller('v1/auth/invitations')
export class AuthInvitationsController {
  constructor(private readonly invitations: StaffInvitationService) {}

  /** The invitee opens the emailed link and chooses a name and password; they then log in as usual. */
  @Post(':token/accept')
  @HttpCode(204)
  accept(
    @Param('token') token: string,
    @Body() dto: AcceptInvitationDto,
    @Ip() ip: string,
  ): Promise<void> {
    return this.invitations.accept(token, dto, ip);
  }
}
