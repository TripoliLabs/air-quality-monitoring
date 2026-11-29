/**
 * The planner's server side: who is signed in, and the saved plans. The access
 * key is traded once for a cookie the page's scripts cannot read; every call
 * after that just sends the cookie along.
 */

import { config } from '../lib/config';
import type { PlanData } from '../lib/planner/types';

export type PlannerRole = 'viewer' | 'editor';
export type PlanVisibility = 'team' | 'public';

export interface PlannerSession {
  name: string;
  role: PlannerRole;
}

export interface PlanSummary {
  id: string;
  name: string;
  visibility: PlanVisibility;
  version: number;
  gateways: number;
  nodes: number;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface Plan extends PlanSummary {
  data: PlanData;
}

export class PlannerApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** On a 409: who saved in between. */
    readonly conflict?: { updatedBy: string; version: number },
  ) {
    super(message);
    this.name = 'PlannerApiError';
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${config.apiBase}/planner${path}`, {
      method,
      credentials: 'include',
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new PlannerApiError('unreachable', 0);
  }
  if (response.status === 204) return undefined as T;
  const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  if (!response.ok) {
    const message = typeof payload?.message === 'string' ? payload.message : response.statusText;
    const conflict =
      response.status === 409 && typeof payload?.updatedBy === 'string'
        ? { updatedBy: payload.updatedBy, version: Number(payload.version) }
        : undefined;
    throw new PlannerApiError(message, response.status, conflict);
  }
  return payload as T;
}

export const plannerApi = {
  /** Who is signed in, or null. */
  async session(): Promise<PlannerSession | null> {
    try {
      return await call<PlannerSession>('GET', '/session');
    } catch (error) {
      if (error instanceof PlannerApiError && error.status === 401) return null;
      throw error;
    }
  },
  signIn: (token: string) => call<PlannerSession>('POST', '/session', { token }),
  signOut: () => call<void>('DELETE', '/session'),
  plans: () => call<PlanSummary[]>('GET', '/plans'),
  plan: (id: string) => call<Plan>('GET', `/plans/${encodeURIComponent(id)}`),
  create: (name: string, data: PlanData, visibility: PlanVisibility = 'team') =>
    call<Plan>('POST', '/plans', { name, visibility, data }),
  save: (
    id: string,
    version: number,
    changes: { name?: string; visibility?: PlanVisibility; data?: PlanData },
  ) => call<Plan>('PUT', `/plans/${encodeURIComponent(id)}`, { version, ...changes }),
  remove: (id: string) => call<void>('DELETE', `/plans/${encodeURIComponent(id)}`),
};
