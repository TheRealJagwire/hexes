import { z } from "zod";
import { isAgent } from "../../shared/agents.ts";
import {
  allowedStatuses,
  roleOf,
  type Status,
  STUDIO_PREFIX,
  WF_CURRENT_KEY,
  WF_ELAPSED_KEY,
  WF_ENDED_AT_KEY,
  WF_INSTANCE_ID_KEY,
  WF_ITEM_ID_KEY,
  WF_KINDS_KEY,
  WF_OVERRIDE_KEY,
  WF_POSITION_KEY,
  WF_SLUG_KEY,
  WF_SOURCE_KEY,
  WF_STARTED_AT_KEY,
  WF_STATUSES_KEY,
  WF_STEP_KEY,
  WF_SUBJECT_ID_KEY,
  WF_WAITING_KEY,
  WF_WORKFLOW_ID_KEY,
  WORKFLOW_INSTANCE_KIND,
  WORKFLOW_ITEM_INSTANCE_KIND,
  WORKFLOW_ITEM_KIND,
  WORKFLOW_KIND,
  WORKFLOWS_DIR,
} from "../../shared/constants.ts";
import { buildIndex, isArchived, prefixOf, projects, summarize } from "../../shared/graph.ts";
import { type Hex, KindSchema, StatusSchema } from "../../shared/schemas.ts";
import type {
  WorkflowInstanceView,
  WorkflowItemInstanceView,
  WorkflowStepView,
  WorkflowView,
} from "../../shared/views.ts";
import {
  average,
  BUILTIN_WORKFLOWS,
  elapsedMs,
  isWorkflowKind,
  metaTime,
  paceRatio,
  startedAt,
  type WorkflowDefinition,
} from "../../shared/workflows.ts";

// ── the file format ─────────────────────────────────────────────────────────

const SLUG_RE = /^[a-z0-9][a-z0-9_-]*$/;

const StepFileSchema = z.object({
  key: z.string().regex(SLUG_RE, "expected lowercase letters, digits, - and _"),
  title: z.string().trim().min(1, "title is required"),
  description: z.string().default(""),
  statuses: z.array(StatusSchema).min(1, "a step covers at least one status"),
  waiting: z.boolean().default(false),
}).strict();

/**
 * `<repo>/.hx/workflows/<slug>.json`. `steps` are in order; each covers the statuses that put a
 * tracked hex in it. A finished (terminal) status ends the workflow, so no step lists one.
 */
export const WorkflowFileSchema = z.object({
  $schema: z.string().optional(),
  title: z.string().trim().min(1, "title is required"),
  description: z.string().default(""),
  kinds: z.array(KindSchema),
  steps: z.array(StepFileSchema).min(1, "a workflow has at least one step"),
}).strict();

/**
 * A workflow file's definition and anything odd about it. Throws a message naming the problem
 * when it cannot be used at all.
 */
export function parseWorkflowFile(
  slug: string,
  text: string,
  source: string,
): { definition: WorkflowDefinition; warnings: string[] } {
  if (!SLUG_RE.test(slug)) {
    throw new Error("the file name must be lowercase letters, digits, - and _, then .json");
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (e) {
    throw new Error(`not valid JSON (${e instanceof Error ? e.message : e})`);
  }
  const parsed = WorkflowFileSchema.safeParse(json);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const at = issue?.path.length ? `${issue.path.join(".")}: ` : "";
    throw new Error(`${at}${issue?.message ?? "not a workflow"}`);
  }
  const file = parsed.data;
  const warnings: string[] = [];
  for (const kind of file.kinds) {
    if (isWorkflowKind(kind) || kind === "core.agent_instance") {
      throw new Error(`kinds: ${kind} hexes are not tracked by workflows`);
    }
  }
  const keys = new Set<string>();
  const owner = new Map<Status, string>();
  for (const s of file.steps) {
    if (keys.has(s.key)) throw new Error(`steps: the key "${s.key}" is used twice`);
    keys.add(s.key);
    for (const status of s.statuses) {
      if (roleOf(status) === "terminal") {
        throw new Error(
          `steps.${s.key}: ${status} finishes a hex, which ends its workflow; leave it out`,
        );
      }
      const other = owner.get(status);
      if (other) throw new Error(`steps.${s.key}: ${status} is already in step "${other}"`);
      owner.set(status, s.key);
      if (file.kinds.length && !file.kinds.some((k) => allowedStatuses(k).includes(status))) {
        warnings.push(`${source}: step "${s.key}": none of its kinds use ${status}`);
      }
    }
  }
  return {
    definition: {
      slug,
      title: file.title,
      description: file.description,
      kinds: [...new Set(file.kinds)],
      steps: file.steps.map((s) => ({ ...s, statuses: [...new Set(s.statuses)] })),
      source,
    },
    warnings,
  };
}

export interface LoadedDefinitions {
  /** By slug: the built-ins, with the repository's files over them. */
  definitions: WorkflowDefinition[];
  warnings: string[];
  /** Slugs whose file could not be read: whatever was loaded for them before is kept. */
  unreadable: Set<string>;
}

/** The built-in workflows and those in `<repoDir>/.hx/workflows`, a file overriding by slug. */
export async function loadDefinitions(repoDir: string | null): Promise<LoadedDefinitions> {
  const bySlug = new Map(BUILTIN_WORKFLOWS.map((d) => [d.slug, d]));
  const warnings: string[] = [];
  const unreadable = new Set<string>();
  const dir = repoDir ? `${repoDir.replace(/\/+$/, "")}/${WORKFLOWS_DIR}` : null;
  const names: string[] = [];
  if (dir) {
    try {
      for await (const entry of Deno.readDir(dir)) {
        if (entry.isFile && entry.name.endsWith(".json")) names.push(entry.name);
      }
    } catch (e) {
      if (!(e instanceof Deno.errors.NotFound)) {
        warnings.push(`${dir}: ${e instanceof Error ? e.message : e}`);
      }
    }
  }
  for (const name of names.sort()) {
    const slug = name.slice(0, -".json".length);
    const path = `${WORKFLOWS_DIR}/${name}`;
    try {
      const text = await Deno.readTextFile(`${dir}/${name}`);
      const { definition, warnings: odd } = parseWorkflowFile(slug, text, path);
      bySlug.set(slug, definition);
      warnings.push(...odd);
    } catch (e) {
      warnings.push(`${path}: ${e instanceof Error ? e.message : e}`);
      unreadable.add(slug);
    }
  }
  return { definitions: [...bySlug.values()], warnings, unreadable };
}

// ── definitions as hexes ────────────────────────────────────────────────────

/** Makes a hex in the data file being changed; the service supplies it. */
export type MakeHex = (o: {
  prefix: string;
  kind: string;
  title: string;
  description: string;
  status: Status;
  createdAt: number;
  meta?: Record<string, string> | undefined;
}) => Promise<Hex>;

const lines = (value: string | undefined) =>
  value?.split("\n").map((s) => s.trim()).filter(Boolean) ?? [];

const inProject = (prefix: string) => (h: Hex) => prefixOf(h.id) === prefix;

/** Sets fields on a hex, touching `lastUpdatedAtTimeInMs` only when something changed. */
function assign(
  hex: Hex,
  fields: Partial<Pick<Hex, "title" | "description" | "status">>,
  meta: Record<string, string | undefined>,
  t: number,
) {
  const before = JSON.stringify(hex);
  Object.assign(hex, fields);
  const next: Record<string, string> = { ...hex.meta };
  for (const [k, v] of Object.entries(meta)) {
    if (v === undefined) delete next[k];
    else next[k] = v;
  }
  if (Object.keys(next).length) hex.meta = next;
  else delete hex.meta;
  if (JSON.stringify(hex) !== before) hex.lastUpdatedAtTimeInMs = t;
}

/** Whether a project has had workflows loaded into it (they are, the first time it changes). */
export function hasWorkflows(hexes: readonly Hex[], prefix: string): boolean {
  return hexes.some((h) => h.kind === WORKFLOW_KIND && prefixOf(h.id) === prefix);
}

/**
 * Brings a project's `core.workflow` and `core.workflow_item` hexes in line with `loaded`: new
 * ones made, changed ones updated, and those no longer defined retired (kept, with their history).
 * A workflow keeps its hex by slug and a step by key, so its timing history carries over edits.
 */
export async function installDefinitions(
  hexes: Hex[],
  prefix: string,
  loaded: Pick<LoadedDefinitions, "definitions" | "unreadable">,
  t: number,
  make: MakeHex,
): Promise<void> {
  const own = hexes.filter(inProject(prefix));
  const workflows = own.filter((h) => h.kind === WORKFLOW_KIND);
  const items = own.filter((h) => h.kind === WORKFLOW_ITEM_KIND);
  const defined = new Set(loaded.definitions.map((d) => d.slug));
  for (const def of loaded.definitions) {
    const meta = {
      [WF_SLUG_KEY]: def.slug,
      [WF_SOURCE_KEY]: def.source,
      [WF_KINDS_KEY]: def.kinds.join("\n") || undefined,
    };
    let wf = workflows.find((w) => w.meta?.[WF_SLUG_KEY] === def.slug);
    if (wf) {
      assign(wf, { title: def.title, description: def.description, status: "available" }, meta, t);
    } else {
      wf = await make({
        prefix,
        kind: WORKFLOW_KIND,
        title: def.title,
        description: def.description,
        status: "available",
        createdAt: t,
        meta: clean(meta),
      });
    }
    const mine = items.filter((i) => i.meta?.[WF_WORKFLOW_ID_KEY] === wf.id);
    const keys = new Set<string>();
    for (const [position, s] of def.steps.entries()) {
      keys.add(s.key);
      const stepMeta = {
        [WF_WORKFLOW_ID_KEY]: wf.id,
        [WF_STEP_KEY]: s.key,
        [WF_POSITION_KEY]: String(position),
        [WF_STATUSES_KEY]: s.statuses.join("\n"),
        [WF_WAITING_KEY]: s.waiting ? "true" : undefined,
      };
      const item = mine.find((i) => i.meta?.[WF_STEP_KEY] === s.key);
      if (item) {
        assign(
          item,
          { title: s.title, description: s.description, status: "available" },
          stepMeta,
          t,
        );
      } else {
        await make({
          prefix,
          kind: WORKFLOW_ITEM_KIND,
          title: s.title,
          description: s.description,
          status: "available",
          createdAt: t,
          meta: clean(stepMeta),
        });
      }
    }
    for (const item of mine) {
      if (!keys.has(item.meta?.[WF_STEP_KEY] ?? "")) assign(item, { status: "retired" }, {}, t);
    }
  }
  for (const wf of workflows) {
    const slug = wf.meta?.[WF_SLUG_KEY] ?? "";
    if (defined.has(slug) || loaded.unreadable.has(slug)) continue;
    assign(wf, { status: "retired" }, {}, t);
    for (const item of items) {
      if (item.meta?.[WF_WORKFLOW_ID_KEY] === wf.id) assign(item, { status: "retired" }, {}, t);
    }
  }
}

function clean(meta: Record<string, string | undefined>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(meta).filter((e): e is [string, string] => e[1] !== undefined),
  );
}

// ── tracking ────────────────────────────────────────────────────────────────

/** Whether a hex can be tracked by a workflow at all: not bookkeeping, not Studio's own. */
function trackable(h: Hex): boolean {
  return !isWorkflowKind(h.kind) && !isAgent(h) && !h.kind.startsWith("studio.") &&
    h.kind !== "core.project";
}

/** Open: not finished and not archived. Only open hexes have a running workflow instance. */
function isOpen(h: Hex): boolean {
  return roleOf(h.status) !== "terminal" && !isArchived(h);
}

/**
 * The workflow a hex follows: the one its `meta.workflow` names, else the first available one
 * listing its kind (a repository's own before a built-in, then by slug).
 */
export function chooseWorkflow(hex: Hex, workflows: readonly Hex[]): Hex | undefined {
  const named = hex.meta?.[WF_OVERRIDE_KEY]?.trim();
  if (named) {
    const w = workflows.find((w) => w.meta?.[WF_SLUG_KEY] === named);
    if (w) return w;
  }
  const rank = (w: Hex) => (w.meta?.[WF_SOURCE_KEY] === "builtin" ? 1 : 0);
  return workflows
    .filter((w) => lines(w.meta?.[WF_KINDS_KEY]).includes(hex.kind))
    .sort((a, b) =>
      rank(a) - rank(b) || (a.meta?.[WF_SLUG_KEY] ?? "").localeCompare(b.meta?.[WF_SLUG_KEY] ?? "")
    )[0];
}

const iso = (t: number) => new Date(t).toISOString();

function endItemInstance(item: Hex, t: number): void {
  if (item.status === "ended") return;
  const elapsed = Math.max(0, t - startedAt(item));
  assign(item, { status: "ended" }, {
    [WF_ENDED_AT_KEY]: iso(t),
    [WF_ELAPSED_KEY]: String(elapsed),
  }, t);
}

/**
 * Keeps every project's workflow instances in step with the hexes they track, after a change:
 *
 * - an open hex whose kind (or `meta.workflow`) has a workflow gets a running instance, and its
 *   status puts that instance in a step: entering a step starts a running item instance, leaving
 *   it ends that one with its elapsed time;
 * - a hex that finishes, is archived or no longer has the workflow ends its instance (and
 *   reopening it picks the same instance up again);
 * - a deleted hex takes its instances with it.
 *
 * Idempotent: a second pass with nothing changed changes nothing.
 */
export async function trackWorkflows(hexes: Hex[], t: number, make: MakeHex): Promise<void> {
  const gone = new Set<string>();
  const ids = new Set(hexes.map((h) => h.id));
  for (const h of hexes) {
    if (
      (h.kind === WORKFLOW_INSTANCE_KIND || h.kind === WORKFLOW_ITEM_INSTANCE_KIND) &&
      !ids.has(h.meta?.[WF_SUBJECT_ID_KEY] ?? "")
    ) gone.add(h.id);
  }
  if (gone.size) hexes.splice(0, hexes.length, ...hexes.filter((h) => !gone.has(h.id)));

  for (const project of projects(buildIndex(hexes))) {
    const prefix = prefixOf(project.id);
    if (!prefix || prefix === STUDIO_PREFIX) continue;
    await trackProject(hexes, prefix, t, make);
  }
}

async function trackProject(hexes: Hex[], prefix: string, t: number, make: MakeHex) {
  const own = hexes.filter(inProject(prefix));
  const workflows = own.filter((h) => h.kind === WORKFLOW_KIND && h.status === "available");
  const items = own.filter((h) => h.kind === WORKFLOW_ITEM_KIND && h.status === "available");
  const byId = new Map(own.map((h) => [h.id, h]));
  const instancesOf = new Map<string, Hex[]>();
  for (const h of own) {
    if (h.kind !== WORKFLOW_INSTANCE_KIND) continue;
    const subject = h.meta?.[WF_SUBJECT_ID_KEY] ?? "";
    instancesOf.set(subject, [...(instancesOf.get(subject) ?? []), h]);
  }

  for (const hex of own) {
    if (!trackable(hex)) continue;
    const open = isOpen(hex);
    const wf = open ? chooseWorkflow(hex, workflows) : undefined;
    const mine = instancesOf.get(hex.id) ?? [];
    for (const inst of mine) {
      if (inst.status === "running" && inst.meta?.[WF_WORKFLOW_ID_KEY] !== wf?.id) {
        endInstance(inst, byId, t);
      }
    }
    if (!wf) continue;

    let inst = mine.find((i) => i.meta?.[WF_WORKFLOW_ID_KEY] === wf.id);
    let fresh = false;
    if (!inst) {
      // A hex already in its status when tracking began has been there since its last change.
      const since = Math.min(hex.lastUpdatedAtTimeInMs, t);
      inst = await make({
        prefix,
        kind: WORKFLOW_INSTANCE_KIND,
        title: `${wf.title}: ${hex.title}`,
        description: "",
        status: "running",
        createdAt: t,
        meta: {
          [WF_WORKFLOW_ID_KEY]: wf.id,
          [WF_SUBJECT_ID_KEY]: hex.id,
          [WF_STARTED_AT_KEY]: iso(since),
        },
      });
      byId.set(inst.id, inst);
      fresh = true;
    } else {
      assign(inst, { title: `${wf.title}: ${hex.title}`, status: "running" }, {
        [WF_ENDED_AT_KEY]: undefined,
      }, t);
    }

    const step = items
      .filter((i) => i.meta?.[WF_WORKFLOW_ID_KEY] === wf.id)
      .find((i) => lines(i.meta?.[WF_STATUSES_KEY]).includes(hex.status));
    const currentId = inst.meta?.[WF_CURRENT_KEY];
    const current = currentId ? byId.get(currentId) : undefined;
    if (current && current.status === "running" && current.meta?.[WF_ITEM_ID_KEY] === step?.id) {
      assign(current, { title: `${step!.title}: ${hex.title}` }, {}, t);
      continue;
    }
    if (current) endItemInstance(current, t);
    if (!step) {
      assign(inst, {}, { [WF_CURRENT_KEY]: undefined }, t);
      continue;
    }
    const since = fresh ? Math.min(hex.lastUpdatedAtTimeInMs, t) : t;
    const next = await make({
      prefix,
      kind: WORKFLOW_ITEM_INSTANCE_KIND,
      title: `${step.title}: ${hex.title}`,
      description: "",
      status: "running",
      createdAt: t,
      meta: {
        [WF_INSTANCE_ID_KEY]: inst.id,
        [WF_ITEM_ID_KEY]: step.id,
        [WF_SUBJECT_ID_KEY]: hex.id,
        [WF_STARTED_AT_KEY]: iso(since),
      },
    });
    byId.set(next.id, next);
    assign(inst, {}, { [WF_CURRENT_KEY]: next.id }, t);
  }
}

function endInstance(inst: Hex, byId: ReadonlyMap<string, Hex>, t: number): void {
  const current = byId.get(inst.meta?.[WF_CURRENT_KEY] ?? "");
  if (current) endItemInstance(current, t);
  assign(inst, { status: "ended" }, {
    [WF_CURRENT_KEY]: undefined,
    [WF_ENDED_AT_KEY]: iso(t),
  }, t);
}

// ── views ───────────────────────────────────────────────────────────────────

/** A project's workflow hexes, gathered once for building views. */
export class WorkflowData {
  readonly workflows: Hex[];
  private readonly items = new Map<string, Hex>();
  private readonly itemInstances = new Map<string, Hex[]>();
  /** Item id → its finished item instances' durations, by item instance id. */
  private readonly durations = new Map<string, Map<string, number>>();
  readonly instances: Hex[];
  private readonly byId: ReadonlyMap<string, Hex>;

  constructor(hexes: readonly Hex[], prefix: string, private readonly now: number) {
    const own = hexes.filter(inProject(prefix));
    this.byId = new Map(own.map((h) => [h.id, h]));
    this.workflows = own.filter((h) => h.kind === WORKFLOW_KIND);
    this.instances = own.filter((h) => h.kind === WORKFLOW_INSTANCE_KIND);
    for (const h of own) {
      if (h.kind === WORKFLOW_ITEM_KIND) this.items.set(h.id, h);
      if (h.kind !== WORKFLOW_ITEM_INSTANCE_KIND) continue;
      const inst = h.meta?.[WF_INSTANCE_ID_KEY] ?? "";
      this.itemInstances.set(inst, [...(this.itemInstances.get(inst) ?? []), h]);
      if (h.status === "ended") {
        const item = h.meta?.[WF_ITEM_ID_KEY] ?? "";
        const done = this.durations.get(item) ?? new Map<string, number>();
        done.set(h.id, elapsedMs(h, now));
        this.durations.set(item, done);
      }
    }
  }

  private stepView(item: Hex): WorkflowStepView {
    const samples = [...(this.durations.get(item.id)?.values() ?? [])];
    return {
      id: item.id,
      key: item.meta?.[WF_STEP_KEY] ?? "",
      title: item.title,
      description: item.description,
      statuses: lines(item.meta?.[WF_STATUSES_KEY]) as Status[],
      waiting: item.meta?.[WF_WAITING_KEY] === "true",
      status: item.status,
      averageMs: average(samples),
      samples: samples.length,
    };
  }

  workflowView(wf: Hex): WorkflowView {
    const steps = [...this.items.values()]
      .filter((i) => i.meta?.[WF_WORKFLOW_ID_KEY] === wf.id)
      // Live steps in order, then retired ones (kept for their history).
      .sort((a, b) =>
        (a.status === "available" ? 0 : 1) - (b.status === "available" ? 0 : 1) ||
        Number(a.meta?.[WF_POSITION_KEY]) - Number(b.meta?.[WF_POSITION_KEY])
      )
      .map((i) => this.stepView(i));
    return {
      id: wf.id,
      slug: wf.meta?.[WF_SLUG_KEY] ?? "",
      title: wf.title,
      description: wf.description,
      source: wf.meta?.[WF_SOURCE_KEY] ?? "",
      kinds: lines(wf.meta?.[WF_KINDS_KEY]),
      status: wf.status,
      steps,
      running:
        this.instances.filter((i) =>
          i.status === "running" && i.meta?.[WF_WORKFLOW_ID_KEY] === wf.id
        ).length,
    };
  }

  private itemInstanceView(h: Hex): WorkflowItemInstanceView {
    const item = this.items.get(h.meta?.[WF_ITEM_ID_KEY] ?? "");
    const step = item ? this.stepView(item) : null;
    const elapsed = elapsedMs(h, this.now);
    // A finished pass is one of the samples: compare it with the others only.
    const others = [...(this.durations.get(item?.id ?? "") ?? [])]
      .filter(([id]) => id !== h.id)
      .map(([, ms]) => ms);
    const averageMs = average(others);
    return {
      id: h.id,
      itemId: item?.id ?? h.meta?.[WF_ITEM_ID_KEY] ?? "",
      key: step?.key ?? "",
      title: step?.title ?? h.title,
      waiting: step?.waiting ?? false,
      status: h.status,
      startedAt: startedAt(h),
      endedAt: h.status === "ended" ? metaTime(h, WF_ENDED_AT_KEY) : null,
      elapsedMs: elapsed,
      averageMs,
      samples: others.length,
      ratio: paceRatio(elapsed, averageMs),
    };
  }

  instanceView(inst: Hex): WorkflowInstanceView {
    const wf = this.byId.get(inst.meta?.[WF_WORKFLOW_ID_KEY] ?? "");
    const subject = this.byId.get(inst.meta?.[WF_SUBJECT_ID_KEY] ?? "");
    const history = (this.itemInstances.get(inst.id) ?? [])
      .map((h) => this.itemInstanceView(h))
      .sort((a, b) => a.startedAt - b.startedAt || a.id.localeCompare(b.id));
    const currentId = inst.meta?.[WF_CURRENT_KEY];
    return {
      id: inst.id,
      workflowId: wf?.id ?? "",
      slug: wf?.meta?.[WF_SLUG_KEY] ?? "",
      workflowTitle: wf?.title ?? "",
      subject: subject
        ? summarize(subject)
        : { id: inst.meta?.[WF_SUBJECT_ID_KEY] ?? "", title: "", kind: "", status: "ended" },
      status: inst.status,
      startedAt: startedAt(inst),
      endedAt: inst.status === "ended" ? metaTime(inst, WF_ENDED_AT_KEY) : null,
      current: (inst.status === "running" && history.find((h) => h.id === currentId)) || null,
      history,
    };
  }
}
