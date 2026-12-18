import { Controller, Get, Header, Param } from '@nestjs/common';
import { PublicApi } from '../../../common/auth/surfaces.js';
import { uuidParam } from '../../../common/pipes/uuid-param.pipe.js';
import { PUBLIC_CACHE_SHORT } from '../../../common/utils/http-cache.js';
import type { PublicMembershipOffersDto } from '../dto/customer-membership.dto.js';
import { PublicMembershipQueries } from '../queries/public-membership.queries.js';

@PublicApi()
@Controller('v1/public/companies')
export class PublicMembershipOffersController {
  constructor(private readonly queries: PublicMembershipQueries) {}

  /** The plans this company sells now, with price, tax and the discount each gives. */
  @Get(':companyId/membership-offers')
  @Header('Cache-Control', PUBLIC_CACHE_SHORT)
  offers(
    @Param('companyId', uuidParam) companyId: string,
  ): Promise<PublicMembershipOffersDto> {
    return this.queries.offers(companyId);
  }
}
