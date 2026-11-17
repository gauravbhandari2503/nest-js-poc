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
import {
  CurrentCompany,
  CurrentUser,
  RequirePermissions,
} from '../../../common/auth/auth.decorators.js';
import type { AuthenticatedUser } from '../../../common/auth/authenticated-user.js';
import { Permission } from '../../../common/auth/permissions.js';
import { AdminApi } from '../../../common/auth/surfaces.js';
import { uuidParam } from '../../../common/pipes/uuid-param.pipe.js';
import type { Page } from '../../../common/utils/pagination/index.js';
import {
  CreateTheaterDto,
  ListTheatersQueryDto,
  type TheaterDto,
  UpdateTheaterDto,
} from '../dto/theater.dto.js';
import { AdminVenueQueries } from '../queries/admin-venue.queries.js';
import { TheaterService } from '../services/theater.service.js';

const actorOf = (user: AuthenticatedUser) => ({ id: user.id, kind: user.kind });

@AdminApi()
@Controller('v1/admin/theaters')
export class AdminTheatersController {
  constructor(
    private readonly theaters: TheaterService,
    private readonly queries: AdminVenueQueries,
  ) {}

  @Get()
  @RequirePermissions(Permission.TheaterRead)
  list(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentCompany() companyId: string,
    @Query() query: ListTheatersQueryDto,
  ): Promise<Page<TheaterDto>> {
    return this.queries.theaters(actorOf(user), companyId, query);
  }

  @Get(':id')
  @RequirePermissions(Permission.TheaterRead)
  get(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentCompany() companyId: string,
    @Param('id', uuidParam) id: string,
  ): Promise<TheaterDto> {
    return this.queries.theater(actorOf(user), companyId, id);
  }

  @Post()
  @RequirePermissions(Permission.TheaterManage)
  create(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentCompany() companyId: string,
    @Body() dto: CreateTheaterDto,
    @Ip() ip: string,
  ): Promise<TheaterDto> {
    return this.theaters.create(actorOf(user), companyId, dto, ip);
  }

  @Patch(':id')
  @RequirePermissions(Permission.TheaterManage)
  update(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentCompany() companyId: string,
    @Param('id', uuidParam) id: string,
    @Body() dto: UpdateTheaterDto,
    @Ip() ip: string,
  ): Promise<TheaterDto> {
    return this.theaters.update(actorOf(user), companyId, id, dto, ip);
  }

  /** Removes the theater and its screens from use; past shows and bookings are kept. */
  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions(Permission.TheaterManage)
  remove(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentCompany() companyId: string,
    @Param('id', uuidParam) id: string,
    @Ip() ip: string,
  ): Promise<void> {
    return this.theaters.remove(actorOf(user), companyId, id, ip);
  }
}
