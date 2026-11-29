import { Module } from '@nestjs/common';
import { PlannerController } from './planner.controller';
import { PlannerGuard } from './planner.guard';
import { PlannerService } from './planner.service';

@Module({
  controllers: [PlannerController],
  providers: [PlannerService, PlannerGuard],
})
export class PlannerModule {}
