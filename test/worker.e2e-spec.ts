import { Test } from '@nestjs/testing';
import { OutboxDispatcher } from '../src/infra/outbox/outbox-dispatcher.js';
import { OutboxHandlerRegistry } from '../src/infra/outbox/outbox-handler.registry.js';
import { WorkerModule } from '../src/worker.module.js';

/**
 * The worker is a second root module that no HTTP test starts, so a provider that cannot be
 * built there would only show up when someone runs `pnpm start:worker`. Compiling it builds
 * every provider (it does not start the polling loop or the queues).
 */
describe('worker module', () => {
  it('builds: every provider, including all the outbox handlers, can be resolved', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [WorkerModule],
    }).compile();
    try {
      expect(moduleRef.get(OutboxDispatcher)).toBeInstanceOf(OutboxDispatcher);
      // Each feature's handlers register themselves when the module initialises; here we
      // only prove the registry they would register with exists and is the shared one.
      expect(moduleRef.get(OutboxHandlerRegistry)).toBeInstanceOf(
        OutboxHandlerRegistry,
      );
    } finally {
      await moduleRef.close();
    }
  });
});
