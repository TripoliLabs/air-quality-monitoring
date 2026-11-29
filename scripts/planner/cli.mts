#!/usr/bin/env node
/**
 * Command-line access to the gateway planner, for people and for tools.
 * It runs the same calculation as the planner page, on the same terrain file.
 *
 *   node scripts/planner/cli.mts help
 *
 * Reading and changing saved plans needs an access key (see docs/planner.md).
 * It is read from ATRIGRID_PLANNER_TOKEN, or from the file
 * ~/.config/atrigrid/planner-token, which `key new --save` writes.
 *   export ATRIGRID_API=https://atrigrid.com/api     (the default)
 *
 * Wherever a plan is asked for, give its id, or the path of a plan saved as a
 * JSON file (which needs no key and no network).
 */

import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { eirpDbm } from "../../apps/dashboard/src/lib/planner/link.ts";
import {
  analyzeLink,
  analyzePlan,
} from "../../apps/dashboard/src/lib/planner/plan.ts";
import {
  adviseNode,
  suggestGateways,
  suggestNodes,
} from "../../apps/dashboard/src/lib/planner/suggest.ts";
import {
  loadTerrainPack,
  type TerrainPack,
} from "../../apps/dashboard/src/lib/planner/terrain.ts";
import {
  DEFAULT_HEIGHT,
  DEFAULT_RADIO,
  type LinkResult,
  type PlanData,
  type Site,
} from "../../apps/dashboard/src/lib/planner/types.ts";

const HELP = `Gateway planner

  plans                                  list saved plans
  show <plan>                            a plan's sites and radio settings
  analyze <plan>                         every node against every gateway
  link <plan> <gateway> <node>           one link in detail
  suggest-gateways <plan> [--count 3] [--area S,W,N,E] [--mast 3] [--apply]
                                         best rooftops for gateways
  suggest-nodes <plan> [--count 5] [--spacing 500] [--area S,W,N,E] [--apply]
  suggest-node <plan> <node> [--radius 80] [--apply]
                                         a better spot or height for a node
  point <lat> <lon>                      ground and building height at a point
  create <name> [--from file.json] [--public]
  add <plan> <gateway|node> <name> <lat> <lon> [--height m] [--mount ground|roof] [--note text]
  move <plan> <site> <lat> <lon>
  set <plan> <site> [--height m] [--mount ground|roof] [--name text] [--note text]
  remove <plan> <site>
  radio <plan> [--node-tx dBm] [--gateway-tx dBm] [--node-gain dBi] [--gateway-gain dBi]
               [--cable dB] [--margin dB] [--clutter dB]
  export <plan>                          the plan as JSON, to stdout
  delete <plan>

Access keys (need the server's admin key in ATRIGRID_ADMIN_KEY)
  key new <name> <viewer|editor> [--save]
                                         mint a key; shown once. With --save it is written to
                                         ~/.config/atrigrid/planner-token and not shown
  key list                               who has a key, and when it was last used
  key revoke <id>                        shut a key out at once

Options
  --json           machine-readable output
  --pack <file>    terrain file (default: apps/dashboard/public/planner-data/tripoli.agtp)

A site is named by its id or its name. <plan> is a plan id or a JSON file.
Changes to a saved plan need an editor's key, from ATRIGRID_PLANNER_TOKEN or
~/.config/atrigrid/planner-token.`;

const here = dirname(fileURLToPath(import.meta.url));
const DEFAULT_PACK = resolve(
  here,
  "../../apps/dashboard/public/planner-data/tripoli.agtp",
);
const API = (process.env.ATRIGRID_API ?? "https://atrigrid.com/api").replace(
  /\/$/,
  "",
);

const TOKEN_FILE = resolve(homedir(), ".config/atrigrid/planner-token");

class Fail extends Error {}

async function accessKey(): Promise<string> {
  const fromEnv = process.env.ATRIGRID_PLANNER_TOKEN?.trim();
  if (fromEnv) return fromEnv;
  const fromFile = await readFile(TOKEN_FILE, "utf8").catch(() => "");
  if (fromFile.trim()) return fromFile.trim();
  throw new Fail(
    `No planner access key. Set ATRIGRID_PLANNER_TOKEN, or put the key in ${TOKEN_FILE}.`,
  );
}

interface Loaded {
  data: PlanData;
  name: string;
  /** Set for a saved plan; absent for a file. */
  id?: string;
  version?: number;
  file?: string;
}

async function api<T>(
  method: string,
  path: string,
  body?: unknown,
  asAdmin = false,
): Promise<T> {
  let auth: Record<string, string>;
  if (asAdmin) {
    const adminKey = process.env.ATRIGRID_ADMIN_KEY?.trim();
    if (!adminKey)
      throw new Fail("Set ATRIGRID_ADMIN_KEY to the server's admin key.");
    auth = { "X-API-Key": adminKey };
  } else {
    auth = { Authorization: `Bearer ${await accessKey()}` };
  }
  const response = await fetch(`${API}/planner${path}`, {
    method,
    headers: {
      ...auth,
      ...(body !== undefined && { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (response.status === 204) return undefined as T;
  const text = await response.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = undefined;
  }
  if (!response.ok) {
    const message = (parsed as { message?: unknown } | undefined)?.message;
    throw new Fail(
      `${method} ${path}: ${response.status} ${typeof message === "string" ? message : text.slice(0, 200)}`,
    );
  }
  return parsed as T;
}

const isFile = (ref: string): boolean =>
  ref.endsWith(".json") || ref.includes("/");

async function loadPlan(ref: string | undefined): Promise<Loaded> {
  if (!ref) throw new Fail("Which plan? Give a plan id or a JSON file.");
  if (isFile(ref)) {
    const raw = JSON.parse(await readFile(ref, "utf8")) as Partial<Loaded> &
      Partial<PlanData>;
    const data = (raw.data ?? raw) as Partial<PlanData>;
    if (!Array.isArray(data.sites))
      throw new Fail(`${ref} is not a plan: it has no "sites" list.`);
    return {
      data: { sites: data.sites, radio: { ...DEFAULT_RADIO, ...data.radio } },
      name: raw.name ?? ref,
      file: ref,
    };
  }
  const plan = await api<{
    id: string;
    name: string;
    version: number;
    data: PlanData;
  }>("GET", `/plans/${ref}`);
  return {
    data: plan.data,
    name: plan.name,
    id: plan.id,
    version: plan.version,
  };
}

async function savePlan(plan: Loaded): Promise<void> {
  if (plan.file) {
    await writeFile(
      plan.file,
      `${JSON.stringify({ name: plan.name, data: plan.data }, null, 2)}\n`,
    );
    return;
  }
  const saved = await api<{ version: number }>("PUT", `/plans/${plan.id}`, {
    version: plan.version,
    data: plan.data,
  });
  plan.version = saved.version;
}

async function loadPack(path: string): Promise<TerrainPack> {
  const bytes = await readFile(path).catch(() => {
    throw new Fail(
      `No terrain file at ${path}. Build it with scripts/planner/build_terrain.py.`,
    );
  });
  return loadTerrainPack(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  );
}

function findSite(
  plan: PlanData,
  ref: string | undefined,
  kind?: Site["kind"],
): Site {
  if (!ref) throw new Fail("Which site? Give its id or name.");
  const pool = kind ? plan.sites.filter((s) => s.kind === kind) : plan.sites;
  const site =
    pool.find((s) => s.id === ref) ??
    pool.find((s) => s.name.toLowerCase() === ref.toLowerCase());
  if (!site) throw new Fail(`No ${kind ?? "site"} "${ref}" in the plan.`);
  return site;
}

function newId(plan: PlanData, kind: Site["kind"]): string {
  const prefix = kind === "gateway" ? "gw" : "n";
  for (let i = 1; ; i++) {
    const id = `${prefix}-${i}`;
    if (!plan.sites.some((s) => s.id === id)) return id;
  }
}

const number = (value: string | undefined, what: string): number => {
  const n = Number(value);
  if (value === undefined || value === "" || !Number.isFinite(n))
    throw new Fail(`${what} must be a number.`);
  return n;
};

const km = (m: number): string =>
  m >= 1000 ? `${(m / 1000).toFixed(2)} km` : `${Math.round(m)} m`;
const SIGHT = {
  clear: "clear",
  partial: "partly blocked",
  blocked: "blocked",
} as const;
const VERDICT = { good: "GOOD", weak: "WEAK", none: "NO LINK" } as const;

function table(rows: string[][]): string {
  const widths = rows[0].map((_, i) =>
    Math.max(...rows.map((r) => r[i].length)),
  );
  return rows
    .map((r) =>
      r
        .map((cell, i) => cell.padEnd(widths[i]))
        .join("  ")
        .trimEnd(),
    )
    .join("\n");
}

function linkLine(link: LinkResult): string {
  const sf = link.spreadingFactor ? `SF${link.spreadingFactor}` : "none";
  return (
    `${VERDICT[link.verdict]}: ${km(link.distanceM)}, line of sight ${SIGHT[link.sight]}, ` +
    `signal ${Math.min(link.uplinkDbm, link.downlinkDbm).toFixed(0)} dBm, ` +
    `${link.marginDb.toFixed(0)} dB to spare at SF12, fastest setting with margin: ${sf}`
  );
}

async function main(): Promise<void> {
  const { values: opt, positionals } = parseArgs({
    allowPositionals: true,
    allowNegative: true,
    options: {
      json: { type: "boolean", default: false },
      pack: { type: "string", default: DEFAULT_PACK },
      apply: { type: "boolean", default: false },
      save: { type: "boolean", default: false },
      public: { type: "boolean", default: false },
      count: { type: "string" },
      spacing: { type: "string" },
      area: { type: "string" },
      mast: { type: "string" },
      radius: { type: "string" },
      from: { type: "string" },
      height: { type: "string" },
      mount: { type: "string" },
      name: { type: "string" },
      note: { type: "string" },
      "node-tx": { type: "string" },
      "gateway-tx": { type: "string" },
      "node-gain": { type: "string" },
      "gateway-gain": { type: "string" },
      cable: { type: "string" },
      margin: { type: "string" },
      clutter: { type: "string" },
    },
  });
  const [command, ...args] = positionals;
  const out = (human: string, data: unknown): void =>
    console.log(opt.json ? JSON.stringify(data, null, 2) : human);
  const mount = (): Site["mount"] | undefined => {
    if (opt.mount === undefined) return undefined;
    if (opt.mount !== "ground" && opt.mount !== "roof")
      throw new Fail('--mount must be "ground" or "roof".');
    return opt.mount;
  };

  switch (command) {
    case undefined:
    case "help":
      console.log(HELP);
      return;

    case "plans": {
      const plans = await api<
        {
          id: string;
          name: string;
          gateways: number;
          nodes: number;
          updatedBy: string;
          updatedAt: string;
          visibility: string;
        }[]
      >("GET", "/plans");
      out(
        plans.length === 0
          ? "No plans yet."
          : table([
              ["ID", "NAME", "GATEWAYS", "NODES", "SEEN BY", "LAST SAVED"],
              ...plans.map((p) => [
                p.id,
                p.name,
                String(p.gateways),
                String(p.nodes),
                p.visibility === "public" ? "anyone with the link" : "team",
                `${p.updatedAt.slice(0, 16).replace("T", " ")} by ${p.updatedBy}`,
              ]),
            ]),
        plans,
      );
      return;
    }

    case "show":
    case "export": {
      const plan = await loadPlan(args[0]);
      if (command === "export") {
        console.log(
          JSON.stringify({ name: plan.name, data: plan.data }, null, 2),
        );
        return;
      }
      const eirp = eirpDbm(plan.data.radio);
      out(
        `${plan.name}\n\n` +
          (plan.data.sites.length === 0
            ? "No sites yet."
            : table([
                ["ID", "KIND", "NAME", "LAT", "LON", "HEIGHT"],
                ...plan.data.sites.map((s) => [
                  s.id,
                  s.kind,
                  s.name,
                  s.lat.toFixed(5),
                  s.lon.toFixed(5),
                  `${s.heightM} m above the ${s.mount}`,
                ]),
              ])) +
          `\n\nRadiated power: node ${eirp.node.toFixed(1)} dBm, gateway ${eirp.gateway.toFixed(1)} dBm ` +
          `(limit in Lebanon: 14 dBm). Fade margin ${plan.data.radio.fadeMarginDb} dB.`,
        plan,
      );
      return;
    }

    case "analyze": {
      const [plan, pack] = await Promise.all([
        loadPlan(args[0]),
        loadPack(opt.pack),
      ]);
      const report = analyzePlan(pack, plan.data);
      const names = new Map(plan.data.sites.map((s) => [s.id, s.name]));
      const rows = report.nodes.map((n) => [
        n.node.name,
        n.best ? VERDICT[n.best.verdict] : "NO GATEWAY",
        n.best ? (names.get(n.best.gatewayId) ?? "") : "",
        n.best ? km(n.best.distanceM) : "",
        n.best ? SIGHT[n.best.sight] : "",
        n.best
          ? `${Math.min(n.best.uplinkDbm, n.best.downlinkDbm).toFixed(0)} dBm`
          : "",
        n.best ? `${n.best.marginDb.toFixed(0)} dB` : "",
        n.best?.spreadingFactor ? `SF${n.best.spreadingFactor}` : "",
        String(n.goodGateways),
      ]);
      const c = report.counts;
      out(
        `${plan.name}: ${c.good} good, ${c.weak} weak, ${c.none + c.unserved} without a link\n\n` +
          (rows.length === 0
            ? "No nodes in the plan."
            : table([
                [
                  "NODE",
                  "LINK",
                  "BEST GATEWAY",
                  "DISTANCE",
                  "LINE OF SIGHT",
                  "SIGNAL",
                  "SPARE",
                  "SETTING",
                  "GOOD GATEWAYS",
                ],
                ...rows,
              ])),
        { name: plan.name, counts: c, nodes: report.nodes },
      );
      return;
    }

    case "link": {
      const [plan, pack] = await Promise.all([
        loadPlan(args[0]),
        loadPack(opt.pack),
      ]);
      const gateway = findSite(plan.data, args[1], "gateway");
      const node = findSite(plan.data, args[2], "node");
      const link = analyzeLink(pack, gateway, node, plan.data.radio);
      out(
        `${gateway.name} to ${node.name}\n${linkLine(link)}\n` +
          `Antennas at ${link.gatewayAltM.toFixed(0)} m and ${link.nodeAltM.toFixed(0)} m above sea level.\n` +
          `Tightest point ${km(link.worstAtM)} from the gateway: the line passes ` +
          `${Math.abs(link.worstClearanceM).toFixed(1)} m ${link.worstClearanceM >= 0 ? "above" : "below"} what stands there.\n` +
          `Loss: ${link.freeSpaceDb.toFixed(1)} dB over open air + ${link.diffractionDb.toFixed(1)} dB for obstacles.` +
          (link.outside
            ? "\nWarning: one end lies outside the terrain data."
            : ""),
        link,
      );
      return;
    }

    case "point": {
      const pack = await loadPack(opt.pack);
      const lat = number(args[0], "lat");
      const lon = number(args[1], "lon");
      const inside = pack.contains(lat, lon);
      const data = {
        lat,
        lon,
        inside,
        groundM: inside ? Number(pack.groundAt(lat, lon).toFixed(1)) : null,
        buildingM: inside ? pack.buildingAt(lat, lon) : null,
      };
      out(
        inside
          ? `Ground ${data.groundM} m above sea level; ` +
              (data.buildingM
                ? `a building ${data.buildingM} m tall stands here.`
                : "no building here.")
          : "That point is outside the terrain data.",
        data,
      );
      return;
    }

    case "suggest-gateways": {
      const [plan, pack] = await Promise.all([
        loadPlan(args[0]),
        loadPack(opt.pack),
      ]);
      let area:
        | { south: number; west: number; north: number; east: number }
        | undefined;
      if (opt.area) {
        const [south, west, north, east] = opt.area
          .split(",")
          .map((v) => number(v, "--area"));
        area = { south, west, north, east };
      }
      const result = suggestGateways(pack, plan.data, {
        count: opt.count ? number(opt.count, "--count") : 3,
        area,
        mastM: opt.mast ? number(opt.mast, "--mast") : undefined,
      });
      if (opt.apply) {
        for (const s of result.suggestions) {
          const id = newId(plan.data, "gateway");
          plan.data.sites.push({
            id,
            kind: "gateway",
            name: `Suggested ${id}`,
            lat: Number(s.lat.toFixed(6)),
            lon: Number(s.lon.toFixed(6)),
            heightM: s.heightM,
            mount: "roof",
          });
        }
        await savePlan(plan);
      }
      const what =
        result.basis === "nodes" ? "nodes in the plan" : "street points";
      out(
        `Judged ${result.candidates} rooftops against ${result.targets} ${what}. ` +
          `Gateways already in the plan reach ${result.coveredBefore}.\n\n` +
          (result.suggestions.length === 0
            ? "No rooftop adds anything."
            : table([
                ["#", "LAT", "LON", "GROUND", "ROOF", "ADDS", "REACHED AFTER"],
                ...result.suggestions.map((s, i) => [
                  String(i + 1),
                  s.lat.toFixed(5),
                  s.lon.toFixed(5),
                  `${s.groundM.toFixed(0)} m`,
                  `${s.buildingM.toFixed(0)} m`,
                  String(s.adds),
                  `${s.coveredAfter} of ${s.targets} (${Math.round((s.coveredAfter / s.targets) * 100)}%)`,
                ]),
              ])) +
          (opt.apply
            ? `\n\nAdded ${result.suggestions.length} gateway(s) to the plan.`
            : ""),
        result,
      );
      return;
    }

    case "suggest-nodes": {
      const [plan, pack] = await Promise.all([
        loadPlan(args[0]),
        loadPack(opt.pack),
      ]);
      let area:
        | { south: number; west: number; north: number; east: number }
        | undefined;
      if (opt.area) {
        const [south, west, north, east] = opt.area
          .split(",")
          .map((v) => number(v, "--area"));
        area = { south, west, north, east };
      }
      const result = suggestNodes(pack, plan.data, {
        count: opt.count ? number(opt.count, "--count") : 5,
        spacingM: opt.spacing ? number(opt.spacing, "--spacing") : undefined,
        area,
      });
      if (opt.apply) {
        for (const s of result.suggestions) {
          const id = newId(plan.data, "node");
          plan.data.sites.push({
            id,
            kind: "node",
            name: `Suggested ${id}`,
            lat: Number(s.lat.toFixed(6)),
            lon: Number(s.lon.toFixed(6)),
            heightM: s.heightM,
            mount: "ground",
          });
        }
        await savePlan(plan);
      }
      out(
        (plan.data.sites.some((s) => s.kind === "gateway")
          ? `Tried ${result.candidates} street spots; ${result.reachable} have a good link. ` +
            `Sites are at least ${result.spacingM} m from every other node.\n\n`
          : "The plan has no gateway. Add one first.\n\n") +
          (result.suggestions.length === 0
            ? "No street spot qualifies."
            : table([
                ["#", "LAT", "LON", "GATEWAY", "DISTANCE", "PATH", "SPARE"],
                ...result.suggestions.map((s, i) => [
                  String(i + 1),
                  s.lat.toFixed(5),
                  s.lon.toFixed(5),
                  s.link.gatewayId,
                  `${Math.round(s.link.distanceM)} m`,
                  s.link.sight,
                  `${s.link.marginDb.toFixed(0)} dB`,
                ]),
              ])) +
          (opt.apply
            ? `\n\nAdded ${result.suggestions.length} node(s) to the plan.`
            : ""),
        result,
      );
      return;
    }

    case "suggest-node": {
      const [plan, pack] = await Promise.all([
        loadPlan(args[0]),
        loadPack(opt.pack),
      ]);
      const node = findSite(plan.data, args[1], "node");
      const advice = adviseNode(
        pack,
        plan.data,
        node.id,
        opt.radius ? number(opt.radius, "--radius") : 80,
      );
      const lines = [
        `${node.name}`,
        advice.current
          ? `As placed: ${linkLine(advice.current)}`
          : "The plan has no gateway yet.",
      ];
      if (advice.raiseToM !== null)
        lines.push(
          `Raising it to ${advice.raiseToM} m at the same spot gives a good link.`,
        );
      if (advice.moves.length > 0) {
        lines.push("", "Better spots nearby:");
        lines.push(
          table([
            ["LAT", "LON", "MOVE", "LINK", "SPARE"],
            ...advice.moves.map((m) => [
              m.lat.toFixed(5),
              m.lon.toFixed(5),
              km(m.movedM),
              VERDICT[m.link.verdict],
              `${m.link.marginDb.toFixed(0)} dB`,
            ]),
          ]),
        );
      } else if (
        advice.current &&
        advice.current.verdict !== "good" &&
        advice.raiseToM === null
      ) {
        lines.push(
          "No better spot nearby and no height up to 15 m fixes it. It needs another gateway.",
        );
      }
      if (opt.apply && advice.moves[0]) {
        node.lat = Number(advice.moves[0].lat.toFixed(6));
        node.lon = Number(advice.moves[0].lon.toFixed(6));
        await savePlan(plan);
        lines.push("", `Moved ${node.name} to the first spot.`);
      }
      out(lines.join("\n"), advice);
      return;
    }

    case "create": {
      if (!args[0]) throw new Fail("Give the new plan a name.");
      const data = opt.from
        ? (await loadPlan(opt.from)).data
        : { sites: [], radio: { ...DEFAULT_RADIO } };
      const plan = await api<{ id: string; name: string }>("POST", "/plans", {
        name: args[0],
        visibility: opt.public ? "public" : "team",
        data,
      });
      out(`Created "${plan.name}": ${plan.id}`, plan);
      return;
    }

    case "add": {
      const plan = await loadPlan(args[0]);
      const kind = args[1];
      if (kind !== "gateway" && kind !== "node")
        throw new Fail('Add a "gateway" or a "node".');
      if (!args[2]) throw new Fail("Give the site a name.");
      const site: Site = {
        id: newId(plan.data, kind),
        kind,
        name: args[2],
        lat: number(args[3], "lat"),
        lon: number(args[4], "lon"),
        heightM: opt.height
          ? number(opt.height, "--height")
          : DEFAULT_HEIGHT[kind].heightM,
        mount: mount() ?? DEFAULT_HEIGHT[kind].mount,
        ...(opt.note && { note: opt.note }),
      };
      plan.data.sites.push(site);
      await savePlan(plan);
      out(`Added ${kind} "${site.name}" as ${site.id}.`, site);
      return;
    }

    case "move":
    case "set":
    case "remove": {
      const plan = await loadPlan(args[0]);
      const site = findSite(plan.data, args[1]);
      if (command === "remove") {
        plan.data.sites = plan.data.sites.filter((s) => s !== site);
      } else if (command === "move") {
        site.lat = number(args[2], "lat");
        site.lon = number(args[3], "lon");
      } else {
        if (opt.height) site.heightM = number(opt.height, "--height");
        const m = mount();
        if (m) site.mount = m;
        if (opt.name) site.name = opt.name;
        if (opt.note !== undefined) site.note = opt.note || undefined;
      }
      await savePlan(plan);
      out(
        `${command === "remove" ? "Removed" : "Updated"} ${site.name}.`,
        site,
      );
      return;
    }

    case "radio": {
      const plan = await loadPlan(args[0]);
      const r = plan.data.radio;
      if (opt["node-tx"]) r.nodeTxDbm = number(opt["node-tx"], "--node-tx");
      if (opt["gateway-tx"])
        r.gatewayTxDbm = number(opt["gateway-tx"], "--gateway-tx");
      if (opt["node-gain"])
        r.nodeGainDbi = number(opt["node-gain"], "--node-gain");
      if (opt["gateway-gain"])
        r.gatewayGainDbi = number(opt["gateway-gain"], "--gateway-gain");
      if (opt.cable) r.cableLossDb = number(opt.cable, "--cable");
      if (opt.margin) r.fadeMarginDb = number(opt.margin, "--margin");
      if (opt.clutter) r.clutterDb = number(opt.clutter, "--clutter");
      await savePlan(plan);
      const eirp = eirpDbm(r);
      out(
        `Radiated power: node ${eirp.node.toFixed(1)} dBm, gateway ${eirp.gateway.toFixed(1)} dBm (limit 14 dBm).`,
        r,
      );
      return;
    }

    case "key": {
      const [action, ...rest] = args;
      if (action === "new") {
        const [name, role] = rest;
        if (!name || (role !== "viewer" && role !== "editor"))
          throw new Fail("Usage: key new <name> <viewer|editor> [--save]");
        const made = await api<{
          id: string;
          name: string;
          role: string;
          token: string;
        }>("POST", "/members", { name, role }, true);
        if (opt.save) {
          await mkdir(dirname(TOKEN_FILE), { recursive: true, mode: 0o700 });
          await writeFile(TOKEN_FILE, `${made.token}\n`, { mode: 0o600 });
          await chmod(TOKEN_FILE, 0o600);
          const { token: _hidden, ...shown } = made;
          out(
            `Minted a key for "${name}" (${role}, ${made.id}) and saved it to ${TOKEN_FILE}.`,
            {
              ...shown,
              savedTo: TOKEN_FILE,
            },
          );
        } else {
          out(
            `Key for "${name}" (${role}, ${made.id}). It is shown this once only:\n\n${made.token}`,
            made,
          );
        }
        return;
      }
      if (action === "list") {
        const members = await api<
          {
            id: string;
            name: string;
            role: string;
            lastUsedAt: string | null;
            revokedAt: string | null;
          }[]
        >("GET", "/members", undefined, true);
        out(
          members.length === 0
            ? "Nobody has a key yet."
            : table([
                ["ID", "NAME", "ROLE", "LAST USED", "STATE"],
                ...members.map((m) => [
                  m.id,
                  m.name,
                  m.role,
                  m.lastUsedAt
                    ? m.lastUsedAt.slice(0, 16).replace("T", " ")
                    : "never",
                  m.revokedAt ? "revoked" : "active",
                ]),
              ]),
          members,
        );
        return;
      }
      if (action === "revoke") {
        if (!rest[0]) throw new Fail("Usage: key revoke <id>");
        await api("DELETE", `/members/${rest[0]}`, undefined, true);
        out("Revoked. That key no longer opens anything.", {
          revoked: rest[0],
        });
        return;
      }
      throw new Fail("Usage: key new|list|revoke");
    }

    case "delete": {
      if (!args[0] || isFile(args[0]))
        throw new Fail("Give the id of a saved plan.");
      await api("DELETE", `/plans/${args[0]}`);
      out("Deleted.", { deleted: args[0] });
      return;
    }

    default:
      throw new Fail(`Unknown command "${command}". Run with "help".`);
  }
}

main().catch((error: unknown) => {
  if (error instanceof Fail) {
    console.error(error.message);
    process.exit(1);
  }
  throw error;
});
