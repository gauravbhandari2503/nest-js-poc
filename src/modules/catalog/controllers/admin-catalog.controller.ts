import { Controller, Get, Param, Query } from '@nestjs/common';
import { AdminApi } from '../../../common/auth/surfaces.js';
import { uuidParam } from '../../../common/pipes/uuid-param.pipe.js';
import type { Page } from '../../../common/utils/pagination/index.js';
import { type CityDto, ListCitiesQueryDto } from '../dto/city.dto.js';
import { ListMoviesQueryDto, type MovieDto } from '../dto/movie.dto.js';
import { AdminCatalogQueries } from '../queries/admin-catalog.queries.js';

/** The shared catalog, read-only, for any staff member scheduling shows. */
@AdminApi()
@Controller('v1/admin')
export class AdminCatalogController {
  constructor(private readonly queries: AdminCatalogQueries) {}

  @Get('cities')
  cities(@Query() query: ListCitiesQueryDto): Promise<Page<CityDto>> {
    return this.queries.cities(query);
  }

  @Get('movies')
  movies(@Query() query: ListMoviesQueryDto): Promise<Page<MovieDto>> {
    return this.queries.movies(query);
  }

  @Get('movies/:id')
  movie(@Param('id', uuidParam) id: string): Promise<MovieDto> {
    return this.queries.movie(id);
  }
}
