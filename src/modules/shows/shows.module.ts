import { Global, Module } from '@nestjs/common';
import { UPCOMING_SHOWS_LOOKUP } from '../../common/utils/upcoming-shows/upcoming-shows-lookup.js';
import { AuditModule } from '../audit/index.js';
import { CatalogModule } from '../catalog/index.js';
import { VenuesModule } from '../venues/index.js';
import { AdminShowsController } from './controllers/admin-shows.controller.js';
import { AdminShowQueries } from './queries/admin-show.queries.js';
import { ShowService } from './services/show.service.js';
import { UpcomingShowsService } from './services/upcoming-shows.service.js';

/**
 * Global so `venues` and `catalog`, which sit below it and cannot import it, can resolve
 * `UPCOMING_SHOWS_LOOKUP` (the same arrangement as `RbacModule` and `PERMISSIONS_LOOKUP`).
 */
@Global()
@Module({
  imports: [AuditModule, CatalogModule, VenuesModule],
  controllers: [AdminShowsController],
  providers: [
    ShowService,
    AdminShowQueries,
    UpcomingShowsService,
    { provide: UPCOMING_SHOWS_LOOKUP, useExisting: UpcomingShowsService },
  ],
  exports: [UPCOMING_SHOWS_LOOKUP],
})
export class ShowsModule {}
