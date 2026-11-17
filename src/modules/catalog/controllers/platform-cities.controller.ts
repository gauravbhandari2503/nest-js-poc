import {
  Body,
  Controller,
  Get,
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
  type CityDto,
  CreateCityDto,
  ListCitiesQueryDto,
  UpdateCityDto,
} from '../dto/city.dto.js';
import { PlatformCatalogQueries } from '../queries/platform-catalog.queries.js';
import { CityService } from '../services/city.service.js';

const actorOf = (user: AuthenticatedUser) => ({ id: user.id, kind: user.kind });

@PlatformApi()
@Controller('v1/platform/cities')
export class PlatformCitiesController {
  constructor(
    private readonly cities: CityService,
    private readonly queries: PlatformCatalogQueries,
  ) {}

  @Post()
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateCityDto,
    @Ip() ip: string,
  ): Promise<CityDto> {
    return this.cities.create(actorOf(user), dto, ip);
  }

  @Get()
  list(@Query() query: ListCitiesQueryDto): Promise<Page<CityDto>> {
    return this.queries.cities(query);
  }

  @Get(':id')
  get(@Param('id', uuidParam) id: string): Promise<CityDto> {
    return this.queries.city(id);
  }

  /** Rename, change the state, or switch the city on or off (`isActive`). */
  @Patch(':id')
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', uuidParam) id: string,
    @Body() dto: UpdateCityDto,
    @Ip() ip: string,
  ): Promise<CityDto> {
    return this.cities.update(actorOf(user), id, dto, ip);
  }
}
