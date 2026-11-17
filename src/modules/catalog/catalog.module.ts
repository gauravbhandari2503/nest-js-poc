import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/index.js';
import { AdminCatalogController } from './controllers/admin-catalog.controller.js';
import { PlatformCitiesController } from './controllers/platform-cities.controller.js';
import { PlatformMoviesController } from './controllers/platform-movies.controller.js';
import { AdminCatalogQueries } from './queries/admin-catalog.queries.js';
import { PlatformCatalogQueries } from './queries/platform-catalog.queries.js';
import { CatalogLookupService } from './services/catalog-lookup.service.js';
import { CityService } from './services/city.service.js';
import { MovieService } from './services/movie.service.js';

@Module({
  imports: [AuditModule],
  controllers: [
    PlatformCitiesController,
    PlatformMoviesController,
    AdminCatalogController,
  ],
  providers: [
    CityService,
    MovieService,
    PlatformCatalogQueries,
    AdminCatalogQueries,
    CatalogLookupService,
  ],
  exports: [CatalogLookupService],
})
export class CatalogModule {}
