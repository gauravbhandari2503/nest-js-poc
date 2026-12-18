import { IsUUID } from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination-query.dto.js';
import type { MembershipView } from '../domain/membership-rules.js';

export class PurchaseMembershipDto {
  /** The offer to buy, from `GET /v1/public/companies/{id}/membership-offers`. */
  @IsUUID()
  offerId: string;
}

export class ListMyMembershipsQueryDto extends PaginationQueryDto {}

/** A plan a company sells right now, and what it costs. */
export class PublicMembershipOfferDto {
  /** Pass this to buy it. */
  offerId: string;
  plan: {
    id: string;
    name: string;
    durationDays: number;
    /** Off seat prices at this company's theaters, in basis points (1000 is 10%). */
    discountBps: number;
    benefits: string;
  };
  /** Paise, before tax: the company's own price. */
  price: number;
  taxAmount: number;
  /** What the customer pays: `price + taxAmount`. */
  totalAmount: number;
}

export class PublicMembershipOffersDto {
  company: { id: string; name: string };
  offers: PublicMembershipOfferDto[];
}

export class MembershipPaymentDto {
  id: string;
  provider: string;
  /** The gateway's order id. */
  orderId: string;
  amount: number;
  currency: string;
  status: 'INITIATED' | 'SUCCEEDED' | 'FAILED';
}

export class CustomerMembershipDto {
  id: string;
  /**
   * `PENDING` payment not settled yet; `ACTIVE` giving its discount; `EXPIRED` past its end;
   * `FAILED` the payment failed.
   */
  status: MembershipView;
  company: { id: string; name: string };
  plan: { name: string; benefits: string };
  /** Fixed when it was bought: a later edit of the plan never changes it. */
  discountBps: number;
  durationDays: number;
  /** Set once paid. */
  startsAt: Date | null;
  endsAt: Date | null;
  /** Paise before tax, and the tax on it. */
  pricePaid: number;
  taxAmount: number;
  /** Null for a free plan. */
  payment: MembershipPaymentDto | null;
  createdAt: Date;
}

export class MembershipInvoiceDto {
  number: string;
  issuedAt: Date;
  company: { name: string };
  customer: { fullName: string; email: string };
  plan: { name: string; durationDays: number };
  startsAt: Date | null;
  endsAt: Date | null;
  price: number;
  taxAmount: number;
  totalAmount: number;
}
