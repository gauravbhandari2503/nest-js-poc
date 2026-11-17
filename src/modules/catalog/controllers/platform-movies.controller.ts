import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Ip,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { CurrentUser } from '../../../common/auth/auth.decorators.js';
import type { AuthenticatedUser } from '../../../common/auth/authenticated-user.js';
import { PlatformApi } from '../../../common/auth/surfaces.js';
import { uuidParam } from '../../../common/pipes/uuid-param.pipe.js';
import type { Page } from '../../../common/utils/pagination/index.js';
import {
  CreateMovieDto,
  ListPlatformMoviesQueryDto,
  type PlatformMovieDto,
  UpdateMovieDto,
} from '../dto/movie.dto.js';
import { PlatformCatalogQueries } from '../queries/platform-catalog.queries.js';
import { MovieService } from '../services/movie.service.js';

const actorOf = (user: AuthenticatedUser) => ({ id: user.id, kind: user.kind });

@PlatformApi()
@Controller('v1/platform/movies')
export class PlatformMoviesController {
  constructor(
    private readonly movies: MovieService,
    private readonly queries: PlatformCatalogQueries,
  ) {}

  @Post()
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateMovieDto,
    @Ip() ip: string,
  ): Promise<PlatformMovieDto> {
    return this.movies.create(actorOf(user), dto, ip);
  }

  @Get()
  list(
    @Query() query: ListPlatformMoviesQueryDto,
  ): Promise<Page<PlatformMovieDto>> {
    return this.queries.movies(query);
  }

  @Get(':id')
  get(@Param('id', uuidParam) id: string): Promise<PlatformMovieDto> {
    return this.queries.movie(id);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuidParam) id: string,
    @Body() dto: UpdateMovieDto,
    @Ip() ip: string,
  ): Promise<PlatformMovieDto> {
    return this.movies.update(actorOf(user), id, dto, ip);
  }

  /** Removes the movie from the catalog (kept in the database for past shows and bookings). */
  @Delete(':id')
  @HttpCode(204)
  remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuidParam) id: string,
    @Ip() ip: string,
  ): Promise<void> {
    return this.movies.remove(actorOf(user), id, ip);
  }
}
