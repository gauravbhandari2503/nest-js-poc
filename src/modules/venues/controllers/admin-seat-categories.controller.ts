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
  CreateSeatCategoryDto,
  ListSeatCategoriesQueryDto,
  type SeatCategoryDto,
  UpdateSeatCategoryDto,
} from '../dto/seat-category.dto.js';
import { AdminScreenQueries } from '../queries/admin-screen.queries.js';
import { SeatCategoryService } from '../services/seat-category.service.js';

const actorOf = (user: AuthenticatedUser) => ({ id: user.id, kind: user.kind });

@AdminApi()
@Controller('v1/admin/seat-categories')
export class AdminSeatCategoriesController {
  constructor(
    private readonly categories: SeatCategoryService,
    private readonly queries: AdminScreenQueries,
  ) {}

  @Get()
  @RequirePermissions(Permission.ScreenRead)
  list(
    @CurrentCompany() companyId: string,
    @Query() query: ListSeatCategoriesQueryDto,
  ): Promise<Page<SeatCategoryDto>> {
    return this.queries.seatCategories(companyId, query);
  }

  @Get(':id')
  @RequirePermissions(Permission.ScreenRead)
  get(
    @CurrentCompany() companyId: string,
    @Param('id', uuidParam) id: string,
  ): Promise<SeatCategoryDto> {
    return this.queries.seatCategory(companyId, id);
  }

  @Post()
  @RequirePermissions(Permission.ScreenManage)
  create(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentCompany() companyId: string,
    @Body() dto: CreateSeatCategoryDto,
    @Ip() ip: string,
  ): Promise<SeatCategoryDto> {
    return this.categories.create(actorOf(user), companyId, dto, ip);
  }

  @Patch(':id')
  @RequirePermissions(Permission.ScreenManage)
  update(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentCompany() companyId: string,
    @Param('id', uuidParam) id: string,
    @Body() dto: UpdateSeatCategoryDto,
    @Ip() ip: string,
  ): Promise<SeatCategoryDto> {
    return this.categories.update(actorOf(user), companyId, id, dto, ip);
  }

  /** Only a category nothing uses can be deleted. */
  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions(Permission.ScreenManage)
  remove(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentCompany() companyId: string,
    @Param('id', uuidParam) id: string,
    @Ip() ip: string,
  ): Promise<void> {
    return this.categories.remove(actorOf(user), companyId, id, ip);
  }
}
