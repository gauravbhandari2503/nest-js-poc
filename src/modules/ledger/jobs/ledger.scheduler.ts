import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import type { Queue } from 'bullmq';

export const LEDGER_QUEUE = 'ledger';
const EVERY_MS = 60_000;

/** Runs the money job every minute. One schedule for the whole platform, however many workers run. */
@Injectable()
export class LedgerScheduler implements OnModuleInit {
  private readonly logger = new Logger(LedgerScheduler.name);

  constructor(@InjectQueue(LEDGER_QUEUE) private readonly queue: Queue) {}

  async onModuleInit(): Promise<void> {
    try {
      await this.queue.upsertJobScheduler(
        'ledger-tick',
        { every: EVERY_MS },
        { name: 'tick', opts: { removeOnComplete: true, removeOnFail: 50 } },
      );
    } catch (error) {
      this.logger.error(`Could not schedule the ledger run: ${String(error)}`);
    }
  }
}
