import {
  Body,
  Controller,
  Get,
  HttpCode,
  Ip,
  Param,
  Patch,
  Post,
  Put,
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
  CancelShowDto,
  CreateShowDto,
  ListShowsQueryDto,
  SetShowPricesDto,
  type ShowDto,
  type ShowSettingsDto,
  UpdateShowDto,
} from '../dto/show.dto.js';
import { AdminShowQueries } from '../queries/admin-show.queries.js';
import { ShowService } from '../services/show.service.js';

const actorOf = (user: AuthenticatedUser) => ({ id: user.id, kind: user.kind });

@AdminApi()
@Controller('v1/admin/shows')
export class AdminShowsController {
  constructor(
    private readonly shows: ShowService,
    private readonly queries: AdminShowQueries,
  ) {}

  @Get()
  @RequirePermissions(Permission.ShowRead)
  list(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentCompany() companyId: string,
    @Query() query: ListShowsQueryDto,
  ): Promise<Page<ShowDto>> {
    return this.queries.list(actorOf(user), companyId, query);
  }

  /** Declared before `:id`, so "settings" is never read as an id. */
  @Get('settings')
  @RequirePermissions(Permission.ShowRead)
  settings(): ShowSettingsDto {
    return this.queries.settings();
  }

  @Post()
  @RequirePermissions(Permission.ShowManage)
  create(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentCompany() companyId: string,
    @Body() dto: CreateShowDto,
    @Ip() ip: string,
  ): Promise<ShowDto> {
    return this.shows.create(actorOf(user), companyId, dto, ip);
  }

  @Get(':id')
  @RequirePermissions(Permission.ShowRead)
  get(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentCompany() companyId: string,
    @Param('id', uuidParam) id: string,
  ): Promise<ShowDto> {
    return this.queries.get(actorOf(user), companyId, id);
  }

  @Patch(':id')
  @RequirePermissions(Permission.ShowManage)
  update(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentCompany() companyId: string,
    @Param('id', uuidParam) id: string,
    @Body() dto: UpdateShowDto,
    @Ip() ip: string,
  ): Promise<ShowDto> {
    return this.shows.update(actorOf(user), companyId, id, dto, ip);
  }

  /** Replaces the whole price list: one price for every seat category of the screen. */
  @Put(':id/prices')
  @RequirePermissions(Permission.ShowManage)
  setPrices(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentCompany() companyId: string,
    @Param('id', uuidParam) id: string,
    @Body() dto: SetShowPricesDto,
    @Ip() ip: string,
  ): Promise<ShowDto> {
    return this.shows.setPrices(actorOf(user), companyId, id, dto, ip);
  }

  @Post(':id/cancellation')
  @HttpCode(200)
  @RequirePermissions(Permission.ShowCancel)
  cancel(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentCompany() companyId: string,
    @Param('id', uuidParam) id: string,
    @Body() dto: CancelShowDto,
    @Ip() ip: string,
  ): Promise<ShowDto> {
    return this.shows.cancel(actorOf(user), companyId, id, dto, ip);
  }
}
