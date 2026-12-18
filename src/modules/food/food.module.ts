import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/index.js';
import { AdminFoodItemsController } from './controllers/admin-food-items.controller.js';
import { PublicFoodController } from './controllers/public-food.controller.js';
import { AdminFoodQueries } from './queries/admin-food.queries.js';
import { PublicFoodQueries } from './queries/public-food.queries.js';
import { FoodItemService } from './services/food-item.service.js';

@Module({
  imports: [AuditModule],
  controllers: [AdminFoodItemsController, PublicFoodController],
  providers: [FoodItemService, AdminFoodQueries, PublicFoodQueries],
})
export class FoodModule {}
