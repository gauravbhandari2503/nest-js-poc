import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { OutboxHandlerRegistry } from './outbox-handler.registry.js';
import type { OutboxMessage } from './outbox.types.js';

interface ClaimedRow {
  id: string;
  type: string;
  aggregate_id: string;
  payload: {
    meta?: { correlationId?: string | null };
    data?: Record<string, unknown>;
  };
  attempts: number;
}

export const OUTBOX_BATCH_SIZE = 50;
const POLL_INTERVAL_MS = 1000;
/** How long a claimed row is invisible to other workers; longer than any handler should take. */
export const OUTBOX_LEASE_SECONDS = 120;
const MAX_BACKOFF_SECONDS = 300;

/** Retry delay: 2, 4, 8... seconds, capped at five minutes. */
export const backoffSeconds = (attempts: number): number =>
  Math.min(2 ** Math.max(attempts, 1), MAX_BACKOFF_SECONDS);

/**
 * Runs in the worker process. Every second it claims pending outbox rows, hands each to
 * the registered handlers, and marks it processed. Delivery is at least once: a crash
 * after a handler ran but before the row is marked means the handler runs again, so
 * handlers must be idempotent.
 *
 * Skeleton: handlers are registered in-process via `OutboxHandlerRegistry`. When the
 * BullMQ queues exist, the handler for each event type enqueues a job (with a
 * deterministic jobId) instead of doing the work itself.
 */
@Injectable()
export class OutboxDispatcher implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OutboxDispatcher.name);
  private timer?: NodeJS.Timeout;
  private running = false;
  private onlyTypes: readonly string[] | undefined;

  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: OutboxHandlerRegistry,
  ) {}

  /**
   * Claim only these event types. Unused in production (the worker handles everything); the
   * tests share one outbox table and use it to touch nobody else's rows. A method, not a
   * constructor argument, so Nest has nothing extra to inject.
   */
  limitToTypes(types: readonly string[]): this {
    this.onlyTypes = types;
    return this;
  }

  onModuleInit() {
    this.timer = setInterval(() => void this.tick(), POLL_INTERVAL_MS);
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  /** Never overlaps itself: a slow batch simply delays the next poll. */
  private async tick() {
    if (this.running) return;
    this.running = true;
    try {
      await this.dispatchBatch();
    } catch (error) {
      this.logger.error({ err: error }, 'Outbox dispatch failed');
    } finally {
      this.running = false;
    }
  }

  /**
   * Claims up to `limit` due rows, delivers them in order, and returns how many succeeded.
   *
   * No transaction spans the handlers: they send email and call gateways, and a database
   * transaction held open across that work times out (Prisma's default is 5 s), rolls the
   * "processed" mark back after the side effect already happened, and delivers the event
   * twice. Instead a row is claimed with a short lease (`available_at` pushed forward), the
   * handler runs freely, and a second short write marks the row done or schedules the
   * retry. If this process dies in between, the lease runs out and the row is delivered
   * again, so handlers must still be idempotent (at-least-once).
   */
  async dispatchBatch(limit = OUTBOX_BATCH_SIZE): Promise<number> {
    const rows = await this.claim(limit);
    let delivered = 0;
    for (const row of rows) {
      try {
        await this.deliver(row);
        await this.prisma.outboxEvent.update({
          where: { id: row.id },
          data: { processedAt: new Date() },
        });
        delivered += 1;
      } catch (error) {
        const attempts = row.attempts + 1;
        this.logger.warn(
          { err: error, eventId: row.id, type: row.type, attempts },
          'Outbox handler failed, will retry',
        );
        await this.prisma.outboxEvent.update({
          where: { id: row.id },
          data: {
            attempts,
            availableAt: new Date(Date.now() + backoffSeconds(attempts) * 1000),
          },
        });
      }
    }
    return delivered;
  }

  /**
   * One atomic statement: pick due rows with `FOR UPDATE SKIP LOCKED` (so several workers
   * never take the same row) and lease them. `RETURNING` has no order, so sort by id,
   * which is time-ordered (UUIDv7).
   */
  private async claim(limit: number): Promise<ClaimedRow[]> {
    const rows = await this.prisma.$queryRaw<ClaimedRow[]>`
      UPDATE outbox_events
      SET available_at = now() + (${OUTBOX_LEASE_SECONDS} * interval '1 second')
      WHERE id IN (
        SELECT id
        FROM outbox_events
        WHERE processed_at IS NULL AND available_at <= now()
          AND (${this.onlyTypes ? [...this.onlyTypes] : null}::text[] IS NULL
               OR type = ANY(${this.onlyTypes ? [...this.onlyTypes] : null}::text[]))
        ORDER BY available_at, id
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      )
      RETURNING id, type, aggregate_id, payload, attempts`;
    return rows.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  private async deliver(row: ClaimedRow) {
    const handlers = this.registry.handlersFor(row.type);
    if (handlers.length === 0) {
      // Not "processed": the event stays and retries, so it is delivered once a handler exists.
      throw new Error(`No handler registered for ${row.type}`);
    }
    const message: OutboxMessage = {
      id: row.id,
      type: row.type,
      aggregateId: row.aggregate_id,
      data: row.payload.data ?? {},
      correlationId: row.payload.meta?.correlationId ?? undefined,
      attempts: row.attempts,
    };
    for (const handler of handlers) await handler.handle(message);
  }
}
