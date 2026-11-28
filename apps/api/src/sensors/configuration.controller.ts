import {
  type ConfigurationCommand,
  type ConfigurationCommandRecord,
  ConfigurationCommandRecordSchema,
  ConfigurationCommandSchema,
  type ConfigurationState,
  ConfigurationStateSchema,
} from '@aq/contracts';
import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBadGatewayResponse,
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { createZodDto, ZodValidationPipe } from 'nestjs-zod';
import { AdminOnly } from '../auth/admin.decorator';
import { ConfigurationService } from './configuration.service';

export const ConfigurationCommandDto = createZodDto(ConfigurationCommandSchema);
export class ConfigurationStateDto extends createZodDto(ConfigurationStateSchema) {}
export class ConfigurationCommandRecordDto extends createZodDto(ConfigurationCommandRecordSchema) {}

@ApiTags('sensors')
@Controller('sensors/:deviceId/config')
@ApiNotFoundResponse({ description: 'Sensor not registered' })
export class ConfigurationController {
  constructor(private readonly configuration: ConfigurationService) {}

  @Get()
  @ApiOperation({
    summary: "The node's latest config report and the latest command, with its status",
    description:
      'Status: pending (waiting for the node), applied, rejected (out of range or malformed), ' +
      'timed_out (no report within CONFIG_COMMAND_TIMEOUT_MS), superseded (a newer command ' +
      'replaced it), failed (ChirpStack refused the downlink).',
  })
  @ApiOkResponse({ type: ConfigurationStateDto })
  async get(@Param('deviceId') deviceId: string): Promise<ConfigurationState> {
    return this.configuration.get(deviceId);
  }

  @Post()
  @AdminOnly()
  @HttpCode(202)
  @ApiOperation({
    summary: 'Queue an absolute node setting as a downlink; replaces any command still waiting',
    description:
      'The downlink waits in ChirpStack until the node next uplinks. 202 means queued, not ' +
      'applied: read GET for the outcome.',
  })
  @ApiAcceptedResponse({ type: ConfigurationCommandRecordDto })
  @ApiBody({ type: ConfigurationCommandDto })
  @ApiBadRequestResponse({ description: 'Invalid command, range, precision, or extra fields' })
  @ApiConflictResponse({ description: 'Retired sensor' })
  @ApiBadGatewayResponse({
    description: 'ChirpStack refused or did not answer; the command is kept as failed',
  })
  async post(
    @Param('deviceId') deviceId: string,
    @Body(new ZodValidationPipe(ConfigurationCommandDto)) dto: ConfigurationCommand,
  ): Promise<ConfigurationCommandRecord> {
    return this.configuration.enqueue(deviceId, dto);
  }
}
