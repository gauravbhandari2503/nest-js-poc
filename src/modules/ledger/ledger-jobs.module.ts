import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { LedgerProcessor } from './jobs/ledger.processor.js';
import { LEDGER_QUEUE, LedgerScheduler } from './jobs/ledger.scheduler.js';
import { LedgerRecognitionService } from './services/ledger-recognition.service.js';
import { ShowCompletionService } from './services/show-completion.service.js';

/** Imported by `WorkerModule`: completes ended shows and writes their ledger entries every minute. */
@Module({
  imports: [BullModule.registerQueue({ name: LEDGER_QUEUE })],
  providers: [
    LedgerProcessor,
    LedgerScheduler,
    ShowCompletionService,
    LedgerRecognitionService,
  ],
})
export class LedgerJobsModule {}
