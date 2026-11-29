import {
  type Plan,
  type PlanCreate,
  PlanCreateSchema,
  type PlannerMember,
  type PlannerMemberCreate,
  type PlannerMemberCreated,
  PlannerMemberCreateSchema,
  type PlannerSession,
  type PlannerSessionCreate,
  PlannerSessionCreateSchema,
  type PlanSummary,
  type PlanUpdate,
  PlanUpdateSchema,
} from '@aq/contracts';
import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  Put,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { createZodDto, ZodValidationPipe } from 'nestjs-zod';
import { AdminOnly } from '../auth/admin.decorator';
import { PlannerAccess, PlannerGuard, type PlannerRequest } from './planner.guard';
import { type PlannerIdentity, PlannerService } from './planner.service';
import { sessionCookie } from './planner-auth';

const SessionDto = createZodDto(PlannerSessionCreateSchema);
const MemberDto = createZodDto(PlannerMemberCreateSchema);
const PlanCreateDto = createZodDto(PlanCreateSchema);
const PlanUpdateDto = createZodDto(PlanUpdateSchema);

interface CookieResponse {
  setHeader(name: string, value: string): unknown;
}

function who(request: PlannerRequest): PlannerIdentity {
  if (!request.plannerMember) throw new UnauthorizedException();
  return request.plannerMember;
}

@ApiTags('planner')
@Controller('planner')
@UseGuards(PlannerGuard)
export class PlannerController {
  private readonly secureCookies: boolean;

  constructor(
    private readonly planner: PlannerService,
    config: ConfigService,
  ) {
    this.secureCookies = config.get<string>('NODE_ENV') === 'production';
  }

  @Post('session')
  @HttpCode(200)
  // Ten tries a minute per address: the key is long, this only stops hammering.
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: 'Sign a browser in with an access key; sets an HttpOnly cookie' })
  async signIn(
    @Body(new ZodValidationPipe(SessionDto)) body: PlannerSessionCreate,
    @Res({ passthrough: true }) response: CookieResponse,
  ): Promise<PlannerSession> {
    const member = await this.planner.authenticate(body.token);
    if (!member) throw new UnauthorizedException('That access key is not valid');
    response.setHeader('Set-Cookie', sessionCookie(body.token.trim(), this.secureCookies));
    return { name: member.name, role: member.role };
  }

  @Get('session')
  @PlannerAccess('viewer')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Who is signed in' })
  session(@Req() request: PlannerRequest): PlannerSession {
    const { name, role } = who(request);
    return { name, role };
  }

  @Delete('session')
  @HttpCode(204)
  @ApiOperation({ summary: 'Sign the browser out' })
  signOut(@Res({ passthrough: true }) response: CookieResponse): void {
    response.setHeader('Set-Cookie', sessionCookie(null, this.secureCookies));
  }

  @Get('plans')
  @PlannerAccess('viewer')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Every plan, newest first, without its sites' })
  plans(): Promise<PlanSummary[]> {
    return this.planner.listPlans();
  }

  @Post('plans')
  @PlannerAccess('editor')
  @ApiOperation({ summary: 'Create a plan' })
  create(
    @Body(new ZodValidationPipe(PlanCreateDto)) body: PlanCreate,
    @Req() request: PlannerRequest,
  ): Promise<Plan> {
    return this.planner.createPlan(body, who(request));
  }

  @Get('plans/:id')
  @PlannerAccess('optional')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'One plan. Without an access key, only a public plan is returned' })
  plan(@Param('id') id: string, @Req() request: PlannerRequest): Promise<Plan> {
    return this.planner.getPlan(id, request.plannerMember);
  }

  @Put('plans/:id')
  @PlannerAccess('editor')
  @ApiOperation({
    summary: 'Save a plan over the version you loaded',
    description: '409 if someone else saved since; the body says who and the current version.',
  })
  update(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(PlanUpdateDto)) body: PlanUpdate,
    @Req() request: PlannerRequest,
  ): Promise<Plan> {
    return this.planner.updatePlan(id, body, who(request));
  }

  @Delete('plans/:id')
  @PlannerAccess('editor')
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete a plan' })
  remove(@Param('id') id: string): Promise<void> {
    return this.planner.deletePlan(id);
  }

  @Get('members')
  @AdminOnly()
  @ApiOperation({ summary: 'Everyone with an access key (admin)' })
  members(): Promise<PlannerMember[]> {
    return this.planner.listMembers();
  }

  @Post('members')
  @AdminOnly()
  @ApiOperation({
    summary: 'Mint an access key for a person or a tool (admin)',
    description: 'The key is returned once and cannot be read again.',
  })
  addMember(
    @Body(new ZodValidationPipe(MemberDto)) body: PlannerMemberCreate,
  ): Promise<PlannerMemberCreated> {
    return this.planner.createMember(body);
  }

  @Delete('members/:id')
  @AdminOnly()
  @HttpCode(204)
  @ApiOperation({ summary: 'Revoke an access key at once (admin)' })
  revoke(@Param('id') id: string): Promise<void> {
    return this.planner.revokeMember(id);
  }
}
