import { eq } from 'drizzle-orm';
import type { TelemetryDb } from './client';
import { type NodeHealthRow, nodeHealth } from './schema';

export type NodeHealthChange = Partial<Omit<NodeHealthRow, 'sensorId'>>;

/**
 * Read a node's health row, let `change` work out what changes, and write it
 * back, in one transaction. The row is locked while `change` runs, so two
 * uplinks from the same node processed at once cannot both count from the same
 * starting point.
 */
export async function updateNodeHealth(
  db: TelemetryDb,
  sensorId: string,
  change: (prev: NodeHealthRow | undefined) => NodeHealthChange,
): Promise<void> {
  await db.transaction(async (tx) => {
    const [prev] = await tx
      .select()
      .from(nodeHealth)
      .where(eq(nodeHealth.sensorId, sensorId))
      .for('update');
    const update = change(prev);
    await tx
      .insert(nodeHealth)
      .values({ sensorId, ...update })
      .onConflictDoUpdate({ target: nodeHealth.sensorId, set: update });
  });
}

/** Every node's health row. */
export async function listNodeHealth(db: TelemetryDb): Promise<NodeHealthRow[]> {
  return db.select().from(nodeHealth);
}
