import { z } from 'zod';

/**
 * The gateway planner: a plan is a set of gateways and nodes placed on the map,
 * plus the radio figures to judge them by. The server only stores plans; the
 * dashboard works out line of sight and signal from them.
 */

export const PLANNER_ROLES = ['viewer', 'editor'] as const;
export type PlannerRole = (typeof PLANNER_ROLES)[number];

/** `team`: members only. `public`: anyone with the link can look, nobody else can edit. */
export const PLAN_VISIBILITIES = ['team', 'public'] as const;
export type PlanVisibility = (typeof PLAN_VISIBILITIES)[number];

export const PLAN_MAX_SITES = 1000;

export const PlannerSiteSchema = z.strictObject({
  id: z
    .string()
    .min(1)
    .max(40)
    .regex(/^[A-Za-z0-9_-]+$/),
  kind: z.enum(['gateway', 'node']),
  name: z.string().trim().min(1).max(80),
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  /** Antenna height in metres above the ground or the roof, per `mount`. */
  heightM: z.number().min(0).max(300),
  mount: z.enum(['ground', 'roof']),
  note: z.string().max(500).optional(),
});
export type PlannerSite = z.infer<typeof PlannerSiteSchema>;

export const PlannerRadioSchema = z.strictObject({
  freqMHz: z.number().min(100).max(6000),
  nodeTxDbm: z.number().min(-10).max(30),
  nodeGainDbi: z.number().min(-10).max(20),
  gatewayTxDbm: z.number().min(-10).max(30),
  gatewayGainDbi: z.number().min(-10).max(20),
  cableLossDb: z.number().min(0).max(20),
  fadeMarginDb: z.number().min(0).max(40),
  clutterDb: z.number().min(0).max(60),
});
export type PlannerRadio = z.infer<typeof PlannerRadioSchema>;

export const PlanDataSchema = z.strictObject({
  sites: z
    .array(PlannerSiteSchema)
    .max(PLAN_MAX_SITES)
    .refine((sites) => new Set(sites.map((s) => s.id)).size === sites.length, 'Site ids repeat'),
  radio: PlannerRadioSchema,
});
export type PlanData = z.infer<typeof PlanDataSchema>;

const PlanName = z.string().trim().min(1).max(80);

export const PlanCreateSchema = z.strictObject({
  name: PlanName,
  visibility: z.enum(PLAN_VISIBILITIES).default('team'),
  data: PlanDataSchema,
});
export type PlanCreate = z.infer<typeof PlanCreateSchema>;

/**
 * `version` is the version the editor loaded. If someone else saved since, the
 * server answers 409 and keeps their work.
 */
export const PlanUpdateSchema = z.strictObject({
  version: z.number().int().min(1),
  name: PlanName.optional(),
  visibility: z.enum(PLAN_VISIBILITIES).optional(),
  data: PlanDataSchema.optional(),
});
export type PlanUpdate = z.infer<typeof PlanUpdateSchema>;

export const PlanSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  visibility: z.enum(PLAN_VISIBILITIES),
  version: z.number().int(),
  gateways: z.number().int(),
  nodes: z.number().int(),
  createdBy: z.string(),
  updatedBy: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type PlanSummary = z.infer<typeof PlanSummarySchema>;

export const PlanSchema = PlanSummarySchema.extend({ data: PlanDataSchema });
export type Plan = z.infer<typeof PlanSchema>;

export const PlannerSessionCreateSchema = z.strictObject({
  token: z.string().min(20).max(200),
});
export type PlannerSessionCreate = z.infer<typeof PlannerSessionCreateSchema>;

export const PlannerSessionSchema = z.object({
  name: z.string(),
  role: z.enum(PLANNER_ROLES),
});
export type PlannerSession = z.infer<typeof PlannerSessionSchema>;

export const PlannerMemberCreateSchema = z.strictObject({
  name: z.string().trim().min(1).max(60),
  role: z.enum(PLANNER_ROLES),
});
export type PlannerMemberCreate = z.infer<typeof PlannerMemberCreateSchema>;

export const PlannerMemberSchema = z.object({
  id: z.string(),
  name: z.string(),
  role: z.enum(PLANNER_ROLES),
  createdAt: z.string(),
  lastUsedAt: z.string().nullable(),
  revokedAt: z.string().nullable(),
});
export type PlannerMember = z.infer<typeof PlannerMemberSchema>;

/** The access key is shown once, when the member is created. Only its hash is stored. */
export const PlannerMemberCreatedSchema = PlannerMemberSchema.extend({ token: z.string() });
export type PlannerMemberCreated = z.infer<typeof PlannerMemberCreatedSchema>;
