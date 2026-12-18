import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { LedgerRecognitionService } from '../services/ledger-recognition.service.js';
import { ShowCompletionService } from '../services/show-completion.service.js';
import { LEDGER_QUEUE } from './ledger.scheduler.js';

/** The once-a-minute money run: close the shows that ended, then recognise what they earned. */
@Processor(LEDGER_QUEUE)
export class LedgerProcessor extends WorkerHost {
  private readonly logger = new Logger(LedgerProcessor.name);

  constructor(
    private readonly completion: ShowCompletionService,
    private readonly recognition: LedgerRecognitionService,
  ) {
    super();
  }

  async process(): Promise<{ shows: number; bookings: number }> {
    const shows = await this.completion.completeEnded();
    const bookings = await this.recognition.recogniseDue();
    if (shows > 0 || bookings > 0) {
      this.logger.log(
        `Completed ${shows} shows, recognised ${bookings} bookings`,
      );
    }
    return { shows, bookings };
  }
}
