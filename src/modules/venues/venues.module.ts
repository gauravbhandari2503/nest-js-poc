import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/index.js';
import { AdminScreensController } from './controllers/admin-screens.controller.js';
import { AdminSeatCategoriesController } from './controllers/admin-seat-categories.controller.js';
import { PublicVenuesController } from './controllers/public-venues.controller.js';
import { AdminTheatersController } from './controllers/admin-theaters.controller.js';
import { AdminScreenQueries } from './queries/admin-screen.queries.js';
import { PublicVenueQueries } from './queries/public-venue.queries.js';
import { AdminVenueQueries } from './queries/admin-venue.queries.js';
import { ScreenService } from './services/screen.service.js';
import { SeatCategoryService } from './services/seat-category.service.js';
import { SeatLayoutService } from './services/seat-layout.service.js';
import { TheaterService } from './services/theater.service.js';
import { VenueLookupService } from './services/venue-lookup.service.js';

@Module({
  imports: [AuditModule],
  controllers: [
    AdminTheatersController,
    AdminScreensController,
    AdminSeatCategoriesController,
    PublicVenuesController,
  ],
  providers: [
    TheaterService,
    ScreenService,
    SeatCategoryService,
    SeatLayoutService,
    AdminVenueQueries,
    AdminScreenQueries,
    PublicVenueQueries,
    VenueLookupService,
  ],
  exports: [VenueLookupService],
})
export class VenuesModule {}
