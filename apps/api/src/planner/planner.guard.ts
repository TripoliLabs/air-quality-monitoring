import type { PlannerRole } from '@aq/contracts';
import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { type PlannerIdentity, PlannerService } from './planner.service';
import { originAllowed, readCredentials } from './planner-auth';

/** `optional`: let anyone through, and say who they are if they are signed in. */
export type PlannerAccess = PlannerRole | 'optional';
const ACCESS_KEY = 'planner:access';

/** What a route needs: a viewer, an editor, or nobody in particular. */
export const PlannerAccess = (access: PlannerAccess): MethodDecorator =>
  SetMetadata(ACCESS_KEY, access);

export interface PlannerRequest {
  method: string;
  headers: Record<string, string | string[] | undefined>;
  plannerMember?: PlannerIdentity;
}

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

@Injectable()
export class PlannerGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly planner: PlannerService,
    private readonly config: ConfigService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const access = this.reflector.get<PlannerAccess | undefined>(ACCESS_KEY, context.getHandler());
    if (!access) return true;
    const request = context.switchToHttp().getRequest<PlannerRequest>();
    const credentials = readCredentials(request.headers);

    const member = credentials ? await this.planner.authenticate(credentials.token) : null;
    if (!member) {
      if (access === 'optional') return true;
      throw new UnauthorizedException('Sign in to the planner with your access key');
    }

    if (credentials?.via === 'cookie' && !SAFE.has(request.method)) {
      const origin = request.headers.origin;
      const host = request.headers.host;
      const ok = originAllowed(
        typeof origin === 'string' ? origin : undefined,
        typeof host === 'string' ? host : undefined,
        this.config.get<string>('CORS_ORIGIN'),
      );
      if (!ok) throw new ForbiddenException('This change did not come from the planner page');
    }

    if (access === 'editor' && member.role !== 'editor')
      throw new ForbiddenException('Your access key can look at plans but not change them');
    request.plannerMember = member;
    return true;
  }
}
