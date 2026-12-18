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
  CreateFoodItemDto,
  type FoodItemDto,
  ListFoodItemsQueryDto,
  UpdateFoodItemDto,
} from '../dto/food.dto.js';
import { AdminFoodQueries } from '../queries/admin-food.queries.js';
import { FoodItemService } from '../services/food-item.service.js';

const actorOf = (user: AuthenticatedUser) => ({ id: user.id, kind: user.kind });

@AdminApi()
@Controller('v1/admin/food-items')
export class AdminFoodItemsController {
  constructor(
    private readonly items: FoodItemService,
    private readonly queries: AdminFoodQueries,
  ) {}

  /** The menu by name. */
  @Get()
  @RequirePermissions(Permission.FoodRead)
  list(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentCompany() companyId: string,
    @Query() query: ListFoodItemsQueryDto,
  ): Promise<Page<FoodItemDto>> {
    return this.queries.list(actorOf(user), companyId, query);
  }

  @Get(':id')
  @RequirePermissions(Permission.FoodRead)
  get(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentCompany() companyId: string,
    @Param('id', uuidParam) id: string,
  ): Promise<FoodItemDto> {
    return this.queries.get(actorOf(user), companyId, id);
  }

  @Post()
  @RequirePermissions(Permission.FoodManage)
  create(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentCompany() companyId: string,
    @Body() dto: CreateFoodItemDto,
    @Ip() ip: string,
  ): Promise<FoodItemDto> {
    return this.items.create(actorOf(user), companyId, dto, ip);
  }

  @Patch(':id')
  @RequirePermissions(Permission.FoodManage)
  update(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentCompany() companyId: string,
    @Param('id', uuidParam) id: string,
    @Body() dto: UpdateFoodItemDto,
    @Ip() ip: string,
  ): Promise<FoodItemDto> {
    return this.items.update(actorOf(user), companyId, id, dto, ip);
  }

  /** Removes it from the menu; bookings already made keep their copy. */
  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions(Permission.FoodManage)
  remove(
    @CurrentUser() user: AuthenticatedUser,
    @CurrentCompany() companyId: string,
    @Param('id', uuidParam) id: string,
    @Ip() ip: string,
  ): Promise<void> {
    return this.items.remove(actorOf(user), companyId, id, ip);
  }
}
