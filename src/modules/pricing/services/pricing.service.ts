import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import {
  calculatePrice,
  type PriceBreakdown,
  type PriceInput,
} from '../domain/pricing.calculator.js';
import {
  rateInForce,
  TAX_ITEM_TYPES,
  type TaxItemTypeValue,
  type TaxRates,
} from '../domain/tax-rate.js';

type Db = Pick<Prisma.TransactionClient, 'taxRate'>;

/**
 * What booking and memberships call: the tax rates in force at a moment, and the price of
 * a basket. The calculator itself is pure; this class only loads the rates for it.
 */
@Injectable()
export class PricingService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * The rate per item type in force at `at`. A type with no row yet counts as 0%, so a
   * missing seed never blocks a sale; the seed always provides a row.
   */
  async ratesAt(at: Date, db: Db = this.prisma): Promise<TaxRates> {
    const rows = await db.taxRate.findMany({
      where: { effectiveFrom: { lte: at } },
      select: { itemType: true, rateBps: true, effectiveFrom: true },
    });
    const pick = (type: TaxItemTypeValue) =>
      rateInForce(rows, type, at)?.rateBps ?? 0;
    return Object.fromEntries(
      TAX_ITEM_TYPES.map((type) => [type, pick(type)]),
    ) as TaxRates;
  }

  /** Prices a basket with the rates in force at `at` (the booking's snapshot moment). */
  async price(
    basket: Pick<PriceInput, 'seats' | 'food' | 'discountBps'>,
    at: Date,
    db: Db = this.prisma,
  ): Promise<{ breakdown: PriceBreakdown; rates: TaxRates }> {
    const rates = await this.ratesAt(at, db);
    const breakdown = calculatePrice({
      ...basket,
      ticketTaxBps: rates.TICKET,
      foodTaxBps: rates.FOOD,
    });
    return { breakdown, rates };
  }
}
