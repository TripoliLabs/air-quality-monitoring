import { Module } from '@nestjs/common';
import { ChirpStackClient } from './chirpstack.client';
import { ConfigurationController } from './configuration.controller';
import { ConfigurationService } from './configuration.service';
import { SensorsController } from './sensors.controller';
import { SensorsService } from './sensors.service';

@Module({
  controllers: [SensorsController, ConfigurationController],
  providers: [SensorsService, ConfigurationService, ChirpStackClient],
  exports: [SensorsService],
})
export class SensorsModule {}
