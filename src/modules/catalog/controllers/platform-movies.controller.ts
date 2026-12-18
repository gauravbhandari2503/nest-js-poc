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
  Put,
  Query,
} from '@nestjs/common';
import { CurrentUser } from '../../../common/auth/auth.decorators.js';
import type { AuthenticatedUser } from '../../../common/auth/authenticated-user.js';
import { PlatformApi } from '../../../common/auth/surfaces.js';
import { uuidParam } from '../../../common/pipes/uuid-param.pipe.js';
import type { Page } from '../../../common/utils/pagination/index.js';
import {
  ConfirmImageDto,
  CreateMovieDto,
  type ImageUploadDto,
  ListPlatformMoviesQueryDto,
  type PlatformMovieDto,
  RequestImageUploadDto,
  UpdateMovieDto,
} from '../dto/movie.dto.js';
import { PlatformCatalogQueries } from '../queries/platform-catalog.queries.js';
import { MovieMediaService } from '../services/movie-media.service.js';
import { MovieService } from '../services/movie.service.js';

const actorOf = (user: AuthenticatedUser) => ({ id: user.id, kind: user.kind });

@PlatformApi()
@Controller('v1/platform/movies')
export class PlatformMoviesController {
  constructor(
    private readonly movies: MovieService,
    private readonly media: MovieMediaService,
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

  /**
   * Step 1 of adding a poster or banner: where to upload. The browser then PUTs the file
   * straight to storage, and step 2 (`PUT :id/images/:kind`) attaches it.
   */
  @Post(':id/images/uploads')
  @HttpCode(200)
  requestImageUpload(
    @Param('id', uuidParam) id: string,
    @Body() dto: RequestImageUploadDto,
  ): Promise<ImageUploadDto> {
    return this.media.requestUpload(id, dto);
  }

  /** Step 2: attach the uploaded file as the `poster` or `banner`, replacing the old one. */
  @Put(':id/images/:kind')
  setImage(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuidParam) id: string,
    @Param('kind') kind: string,
    @Body() dto: ConfirmImageDto,
    @Ip() ip: string,
  ): Promise<PlatformMovieDto> {
    return this.media.setImage(actorOf(user), id, kind, dto, ip);
  }

  @Delete(':id/images/:kind')
  @HttpCode(204)
  removeImage(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuidParam) id: string,
    @Param('kind') kind: string,
    @Ip() ip: string,
  ): Promise<void> {
    return this.media.removeImage(actorOf(user), id, kind, ip);
  }
}
