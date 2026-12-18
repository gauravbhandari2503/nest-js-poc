import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DomainError } from '../../../common/errors/domain-error.js';
import { ErrorCode } from '../../../common/errors/error-codes.js';
import type { Env } from '../../../config/env.validation.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import { soldAtTheater } from '../../food/index.js';
import { MembershipLookupService } from '../../memberships/index.js';
import { PaymentService } from '../../payments/index.js';
import { PricingService } from '../../pricing/index.js';
import { holdExpiry, newBookingReference } from '../domain/hold.js';
import type { BookingDto, CreateBookingDto } from '../dto/booking.dto.js';
import { BOOKING_INCLUDE, toBookingDto } from '../dto/booking.mapper.js';
import { BookingExpiryScheduler } from '../queues/booking-expiry.scheduler.js';
import { SeatClaimRepository } from '../repositories/seat-claim.repository.js';
import { isOpenCheckoutViolation } from '../utils/violations.js';
import { BookingConfirmationService } from './booking-confirmation.service.js';
import { BookingExpiryService } from './booking-expiry.service.js';

/**
 * Turns a customer's choice of seats into a pending booking: validates the show and the
 * seats, prices them, and holds them for `BOOKING_HOLD_MINUTES`. It is all one transaction,
 * so a booking either holds every seat it asked for or does not exist.
 */
@Injectable()
export class BookingCheckoutService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
    private readonly pricing: PricingService,
    private readonly claims: SeatClaimRepository,
    private readonly expiry: BookingExpiryService,
    private readonly scheduler: BookingExpiryScheduler,
    private readonly payments: PaymentService,
    private readonly confirmation: BookingConfirmationService,
    private readonly memberships: MembershipLookupService,
  ) {}

  async create(customerId: string, dto: CreateBookingDto): Promise<BookingDto> {
    const now = new Date();
    let held: HeldBooking;
    try {
      held = await this.prisma.$transaction((tx) =>
        this.createIn(tx, customerId, dto, now),
      );
    } catch (error) {
      if (isOpenCheckoutViolation(error)) throw openCheckoutError();
      throw error;
    }

    // The gateway is called after the seats are safely held, never inside the transaction.
    if (held.totalAmount === 0) {
      await this.confirmation.confirmFree(held.id);
    } else {
      try {
        await this.payments.initiateForBooking({
          bookingId: held.id,
          customerId,
          amount: held.totalAmount,
          receipt: held.reference,
        });
      } catch (error) {
        // No way to pay: do not leave the seats stuck for ten minutes.
        await this.expiry.release(
          this.prisma,
          held.id,
          'Payment provider unavailable',
        );
        throw error;
      }
      await this.scheduler.scheduleExpiry(held.id, held.heldUntil);
    }

    const row = await this.prisma.booking.findUniqueOrThrow({
      where: { id: held.id },
      include: BOOKING_INCLUDE,
    });
    return toBookingDto(row, new Date());
  }

  private async createIn(
    tx: Prisma.TransactionClient,
    customerId: string,
    dto: CreateBookingDto,
    now: Date,
  ): Promise<HeldBooking> {
    const show = await tx.show.findFirst({
      where: {
        id: dto.showId,
        movie: { deletedAt: null },
        screen: {
          deletedAt: null,
          theater: {
            deletedAt: null,
            company: { status: 'ACTIVE' },
            city: { isActive: true },
          },
        },
      },
      include: {
        prices: true,
        screen: {
          select: { theaterId: true, theater: { select: { company: true } } },
        },
      },
    });
    if (!show) throw new DomainError(ErrorCode.NotFound, 'Show not found');
    if (show.status !== 'SCHEDULED' || show.startsAt <= now) {
      throw new DomainError(
        ErrorCode.ShowNotBookable,
        'This show is no longer open for booking',
      );
    }

    const seats = await tx.seat.findMany({
      where: {
        id: { in: dto.seatIds },
        screenId: show.screenId,
        isActive: true,
      },
      select: { id: true, seatCategoryId: true },
    });
    if (seats.length !== dto.seatIds.length) {
      const found = new Set(seats.map((s) => s.id));
      throw new DomainError(
        ErrorCode.ValidationFailed,
        'Request validation failed',
        {
          errors: [
            {
              field: 'seatIds',
              message: `not seats of this show's screen: ${dto.seatIds.filter((id) => !found.has(id)).join(', ')}`,
            },
          ],
        },
      );
    }

    const priceOf = new Map(
      show.prices.map((p) => [p.seatCategoryId, p.price]),
    );
    if (seats.some((s) => !priceOf.has(s.seatCategoryId))) {
      throw new DomainError(
        ErrorCode.ShowNotBookable,
        'This show has no price for one of the chosen seats',
      );
    }

    // Holds that ran out must not block this customer, so clear them first: this
    // customer's own stale checkout and any stale hold on the seats asked for.
    const stale = await tx.booking.findMany({
      where: {
        showId: show.id,
        status: 'PENDING',
        heldUntil: { lte: now },
        OR: [
          { customerId },
          { seats: { some: { seatId: { in: dto.seatIds }, status: 'HELD' } } },
        ],
      },
      select: { id: true },
    });
    await this.expiry.expireBookings(
      tx,
      stale.map((b) => b.id),
      now,
    );

    const open = await tx.booking.findFirst({
      where: { customerId, showId: show.id, status: 'PENDING' },
      select: { id: true },
    });
    if (open) throw openCheckoutError(open.id);

    // The customer's membership with this company, if one is in force, discounts the seats.
    const membership = await this.memberships.activeDiscount(
      customerId,
      show.companyId,
      now,
      tx,
    );
    const menu = await this.foodLines(tx, show, dto);
    const { breakdown, rates } = await this.pricing.price(
      {
        seats: seats.map((s) => ({
          seatId: s.id,
          listPrice: priceOf.get(s.seatCategoryId)!,
        })),
        food: menu.map((line) => ({
          foodItemId: line.foodItemId,
          unitPrice: line.unitPrice,
          quantity: line.quantity,
        })),
        discountBps: membership?.discountBps ?? 0,
      },
      now,
      tx,
    );

    const heldUntil = holdExpiry(
      now,
      this.config.get('BOOKING_HOLD_MINUTES', { infer: true }),
    );
    const company = show.screen.theater.company;
    const booking = await tx.booking.create({
      data: {
        reference: newBookingReference(),
        companyId: show.companyId,
        showId: show.id,
        customerId,
        heldUntil,
        customerMembershipId: membership?.customerMembershipId ?? null,
        discountBps: membership?.discountBps ?? 0,
        commissionBps: company.salesCommissionBps,
        seatsSubtotal: breakdown.seatsSubtotal,
        discountAmount: breakdown.discountAmount,
        foodSubtotal: breakdown.foodSubtotal,
        taxAmount: breakdown.taxAmount,
        totalAmount: breakdown.totalAmount,
      },
      select: { id: true, reference: true },
    });

    const categoryOf = new Map(seats.map((s) => [s.id, s.seatCategoryId]));
    const lost = await this.claims.claim(tx, {
      bookingId: booking.id,
      showId: show.id,
      heldUntil,
      seats: breakdown.seats.map((line) => ({
        seatId: line.seatId,
        seatCategoryId: categoryOf.get(line.seatId)!,
        unitPrice: line.listPrice,
        discountAmount: line.discount,
        taxRateBps: rates.TICKET,
        taxAmount: line.tax,
      })),
    });
    if (lost.length > 0) {
      // Throwing rolls the whole transaction back, including the booking row.
      throw new DomainError(
        ErrorCode.SeatUnavailable,
        'Some of these seats were just taken',
        { seatIds: lost },
      );
    }

    if (menu.length > 0) {
      await tx.bookingFoodLine.createMany({
        // `breakdown.food` is in the same order as `menu`, so line i is menu item i.
        data: menu.map((line, i) => ({
          bookingId: booking.id,
          foodItemId: line.foodItemId,
          name: line.name,
          quantity: line.quantity,
          unitPrice: line.unitPrice,
          slot: line.slot,
          taxRateBps: rates.FOOD,
          taxAmount: breakdown.food[i]!.tax,
        })),
      });
    }

    return {
      id: booking.id,
      reference: booking.reference,
      heldUntil,
      totalAmount: breakdown.totalAmount,
    };
  }

  /**
   * The food on the booking, checked against the menu: each item must be live, on sale, and
   * sold at this show's theater. Names and prices are copied so later menu changes never
   * touch the booking.
   */
  private async foodLines(
    tx: Prisma.TransactionClient,
    show: { companyId: string; screen: { theaterId: string } },
    dto: CreateBookingDto,
  ) {
    const wanted = dto.food ?? [];
    if (wanted.length === 0) return [];
    const items = await tx.foodItem.findMany({
      where: {
        id: { in: wanted.map((line) => line.foodItemId) },
        companyId: show.companyId,
        deletedAt: null,
        isAvailable: true,
      },
    });
    const byId = new Map(items.map((item) => [item.id, item]));
    const problems = wanted.flatMap((line, i) => {
      const item = byId.get(line.foodItemId);
      return item && soldAtTheater(item.theaterId, show.screen.theaterId)
        ? []
        : [
            {
              field: `food.${i}.foodItemId`,
              message: "is not on the menu of this show's theater",
            },
          ];
    });
    if (problems.length > 0) {
      throw new DomainError(
        ErrorCode.ValidationFailed,
        'Request validation failed',
        { errors: problems },
      );
    }
    return wanted.map((line) => {
      const item = byId.get(line.foodItemId)!;
      return {
        foodItemId: item.id,
        name: item.name,
        unitPrice: item.price,
        quantity: line.quantity,
        slot: line.slot,
      };
    });
  }
}

interface HeldBooking {
  id: string;
  reference: string;
  heldUntil: Date;
  totalAmount: number;
}

const openCheckoutError = (bookingId?: string) =>
  new DomainError(
    ErrorCode.OpenCheckoutExists,
    'You already have an unpaid booking for this show. Pay for it or cancel it first.',
    bookingId ? { bookingId } : undefined,
  );
