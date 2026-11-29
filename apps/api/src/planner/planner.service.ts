import type {
  Plan,
  PlanCreate,
  PlannerMember,
  PlannerMemberCreate,
  PlannerMemberCreated,
  PlannerRole,
  PlanSummary,
  PlanUpdate,
} from '@aq/contracts';
import {
  type PlannerMemberRow,
  type PlannerPlanRow,
  plannerMembers,
  plannerPlans,
  type RelationalDb,
} from '@aq/db';
import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { RELATIONAL_DB } from '../database/database.module';
import { hashPlannerToken, looksLikePlannerToken, newPlannerToken } from './planner-auth';

export interface PlannerIdentity {
  id: string;
  name: string;
  role: PlannerRole;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Write "last used" at most this often, not on every request. */
const LAST_USED_EVERY_MS = 5 * 60_000;

function summary(row: PlannerPlanRow): PlanSummary {
  return {
    id: row.id,
    name: row.name,
    visibility: row.visibility,
    version: row.version,
    gateways: row.data.sites.filter((s) => s.kind === 'gateway').length,
    nodes: row.data.sites.filter((s) => s.kind === 'node').length,
    createdBy: row.createdBy,
    updatedBy: row.updatedBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function member(row: PlannerMemberRow): PlannerMember {
  return {
    id: row.id,
    name: row.name,
    role: row.role,
    createdAt: row.createdAt.toISOString(),
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    revokedAt: row.revokedAt?.toISOString() ?? null,
  };
}

/** Plans for the gateway planner, and the access keys that open it. */
@Injectable()
export class PlannerService {
  constructor(@Inject(RELATIONAL_DB) private readonly db: RelationalDb) {}

  /** Who holds this access key, or null if it is unknown or revoked. */
  async authenticate(token: string): Promise<PlannerIdentity | null> {
    if (!looksLikePlannerToken(token)) return null;
    const [row] = await this.db
      .select()
      .from(plannerMembers)
      .where(
        and(
          eq(plannerMembers.tokenHash, hashPlannerToken(token)),
          isNull(plannerMembers.revokedAt),
        ),
      )
      .limit(1);
    if (!row) return null;
    if (!row.lastUsedAt || Date.now() - row.lastUsedAt.getTime() > LAST_USED_EVERY_MS) {
      await this.db
        .update(plannerMembers)
        .set({ lastUsedAt: new Date() })
        .where(eq(plannerMembers.id, row.id));
    }
    return { id: row.id, name: row.name, role: row.role };
  }

  async createMember(input: PlannerMemberCreate): Promise<PlannerMemberCreated> {
    const token = newPlannerToken();
    const [row] = await this.db
      .insert(plannerMembers)
      .values({ name: input.name, role: input.role, tokenHash: hashPlannerToken(token) })
      .returning();
    return { ...member(row), token };
  }

  async listMembers(): Promise<PlannerMember[]> {
    const rows = await this.db.select().from(plannerMembers).orderBy(plannerMembers.createdAt);
    return rows.map(member);
  }

  async revokeMember(id: string): Promise<void> {
    if (!UUID.test(id)) throw new NotFoundException('No such member');
    const rows = await this.db
      .update(plannerMembers)
      .set({ revokedAt: new Date() })
      .where(and(eq(plannerMembers.id, id), isNull(plannerMembers.revokedAt)))
      .returning({ id: plannerMembers.id });
    if (rows.length === 0) throw new NotFoundException('No such member');
  }

  async listPlans(): Promise<PlanSummary[]> {
    const rows = await this.db
      .select()
      .from(plannerPlans)
      .where(isNull(plannerPlans.deletedAt))
      .orderBy(desc(plannerPlans.updatedAt));
    return rows.map(summary);
  }

  /** A plan, if this reader may see it. A stranger sees public plans only. */
  async getPlan(id: string, reader: PlannerIdentity | undefined): Promise<Plan> {
    const row = await this.find(id);
    // The same answer for "does not exist" and "not yours to see".
    if (!row || (!reader && row.visibility !== 'public'))
      throw new NotFoundException('No such plan');
    return { ...summary(row), data: row.data };
  }

  async createPlan(input: PlanCreate, author: PlannerIdentity): Promise<Plan> {
    const [row] = await this.db
      .insert(plannerPlans)
      .values({
        name: input.name,
        visibility: input.visibility,
        data: input.data,
        createdBy: author.name,
        updatedBy: author.name,
      })
      .returning();
    return { ...summary(row), data: row.data };
  }

  /**
   * Saves over the version the editor loaded. If the plan moved on since, the
   * save is refused so nobody's work is silently lost.
   */
  async updatePlan(id: string, input: PlanUpdate, author: PlannerIdentity): Promise<Plan> {
    if (!UUID.test(id)) throw new NotFoundException('No such plan');
    const [row] = await this.db
      .update(plannerPlans)
      .set({
        ...(input.name !== undefined && { name: input.name }),
        ...(input.visibility !== undefined && { visibility: input.visibility }),
        ...(input.data !== undefined && { data: input.data }),
        version: sql`${plannerPlans.version} + 1`,
        updatedBy: author.name,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(plannerPlans.id, id),
          eq(plannerPlans.version, input.version),
          isNull(plannerPlans.deletedAt),
        ),
      )
      .returning();
    if (row) return { ...summary(row), data: row.data };

    const current = await this.find(id);
    if (!current) throw new NotFoundException('No such plan');
    throw new ConflictException({
      message: `${current.updatedBy} saved this plan after you opened it`,
      version: current.version,
      updatedBy: current.updatedBy,
      updatedAt: current.updatedAt.toISOString(),
    });
  }

  async deletePlan(id: string): Promise<void> {
    if (!UUID.test(id)) throw new NotFoundException('No such plan');
    const rows = await this.db
      .update(plannerPlans)
      .set({ deletedAt: new Date() })
      .where(and(eq(plannerPlans.id, id), isNull(plannerPlans.deletedAt)))
      .returning({ id: plannerPlans.id });
    if (rows.length === 0) throw new NotFoundException('No such plan');
  }

  private async find(id: string): Promise<PlannerPlanRow | undefined> {
    if (!UUID.test(id)) return undefined;
    const [row] = await this.db
      .select()
      .from(plannerPlans)
      .where(and(eq(plannerPlans.id, id), isNull(plannerPlans.deletedAt)))
      .limit(1);
    return row;
  }
}
