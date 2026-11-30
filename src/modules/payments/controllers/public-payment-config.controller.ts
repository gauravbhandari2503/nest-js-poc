import { Controller, Get, Header } from '@nestjs/common';
import { PublicApi } from '../../../common/auth/surfaces.js';
import { PUBLIC_CACHE_LONG } from '../../../common/utils/http-cache.js';
import type { PaymentConfigDto } from '../dto/payment.dto.js';
import { PaymentGateway } from '../gateway/payment-gateway.js';

@PublicApi()
@Controller('v1/public/payment-config')
export class PublicPaymentConfigController {
  constructor(private readonly gateway: PaymentGateway) {}

  /** Which gateway is live and the public key its checkout widget needs. */
  @Get()
  @Header('Cache-Control', PUBLIC_CACHE_LONG)
  get(): PaymentConfigDto {
    return this.gateway.publicConfig();
  }
}
