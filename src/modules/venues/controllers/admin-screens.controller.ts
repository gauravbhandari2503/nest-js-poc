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
  CreateScreenDto,
  ListScreensQueryDto,
  type ScreenDto,
  UpdateScreenDto,
} from '../dto/screen.dto.js';
import {
  ReplaceSeatLayoutDto,
  type ScreenLayoutDto,
} from '../dto/seat-layout.dto.js';
import { AdminScreenQueries } from '../queries/admin-screen.queries.js';
import { ScreenService } from '../services/screen.service.js';
import {
  type LayoutChangeSummary,
  SeatLayoutService,
} from '../services/seat-layout.service.js';

const actorOf = (user: AuthenticatedUser) => ({ id: user.id, kind: user.kind });

@AdminApi()
@Controller('v1/admin')
export class AdminScreensController {
  constructor(
    private readonly screens: ScreenService,
    private readonly layouts: SeatLayoutService,
    private readonly queries: AdminScreenQueries,
  ) {}

  @Get('theaters/:theaterId/screens')
  @RequirePermissions(Permission.ScreenRead)
  list(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentCompany() companyId: string,
    @Param('theaterId', uuidParam) theaterId: string,
    @Query() query: ListScreensQueryDto,
  ): Promise<Page<ScreenDto>> {
    return this.queries.screens(actorOf(user), companyId, theaterId, query);
  }

  @Post('theaters/:theaterId/screens')
  @RequirePermissions(Permission.ScreenManage)
  create(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentCompany() companyId: string,
    @Param('theaterId', uuidParam) theaterId: string,
    @Body() dto: CreateScreenDto,
    @Ip() ip: string,
  ): Promise<ScreenDto> {
    return this.screens.create(actorOf(user), companyId, theaterId, dto, ip);
  }

  @Get('screens/:id')
  @RequirePermissions(Permission.ScreenRead)
  get(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentCompany() companyId: string,
    @Param('id', uuidParam) id: string,
  ): Promise<ScreenDto> {
    return this.queries.screen(actorOf(user), companyId, id);
  }

  @Patch('screens/:id')
  @RequirePermissions(Permission.ScreenManage)
  rename(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentCompany() companyId: string,
    @Param('id', uuidParam) id: string,
    @Body() dto: UpdateScreenDto,
    @Ip() ip: string,
  ): Promise<ScreenDto> {
    return this.screens.rename(actorOf(user), companyId, id, dto, ip);
  }

  @Delete('screens/:id')
  @HttpCode(204)
  @RequirePermissions(Permission.ScreenManage)
  remove(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentCompany() companyId: string,
    @Param('id', uuidParam) id: string,
    @Ip() ip: string,
  ): Promise<void> {
    return this.screens.remove(actorOf(user), companyId, id, ip);
  }

  /** The screen's current seat layout, grouped by row. */
  @Get('screens/:id/seats')
  @RequirePermissions(Permission.ScreenRead)
  layout(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentCompany() companyId: string,
    @Param('id', uuidParam) id: string,
  ): Promise<ScreenLayoutDto> {
    return this.queries.layout(actorOf(user), companyId, id);
  }

  /** Replaces the whole layout; seats keep their ids when row and number stay. */
  @Put('screens/:id/seats')
  @RequirePermissions(Permission.ScreenManage)
  replaceLayout(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentCompany() companyId: string,
    @Param('id', uuidParam) id: string,
    @Body() dto: ReplaceSeatLayoutDto,
    @Ip() ip: string,
  ): Promise<LayoutChangeSummary> {
    return this.layouts.replace(actorOf(user), companyId, id, dto, ip);
  }
}
