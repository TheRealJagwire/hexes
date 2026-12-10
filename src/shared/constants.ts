// Plain constants with no dependencies, so the client bundle does not pull in zod.
/** Every status any kind can use. Which ones a given kind allows is in `KIND_WORKFLOWS`. */
export const STATUSES = [
  "ready",
  "in_progress",
  "in_review",
  "verified",
  "blocked",
  "done",
  "blessed",
  "answered",
  "pull_requested",
  "merged",
  "closed",
  "draft",
  "published",
  "known",
  "retired",
  "available",
  "running",
  "ended",
] as const;
export type Status = (typeof STATUSES)[number];

/**
 * What a status means to the engine, independent of its name: `waiting` on dependencies,
 * `actionable` (someone can pick it up), `active` (being worked) or `terminal` (finished).
 */
export type StatusRole = "waiting" | "actionable" | "active" | "terminal";

export interface StatusInfo {
  role: StatusRole;
  /** Whether a dependency in this status counts as finished for the hexes that depend on it. */
  satisfies: boolean;
}

export const STATUS_INFO: Record<Status, StatusInfo> = {
  blocked: { role: "waiting", satisfies: false },
  ready: { role: "actionable", satisfies: false },
  in_progress: { role: "active", satisfies: false },
  // Work whose pull request is open, waiting for review. Set only by opening one.
  in_review: { role: "active", satisfies: false },
  verified: { role: "active", satisfies: false },
  done: { role: "terminal", satisfies: true },
  // A design that has been approved: it can be broken down, so what depends on it unblocks.
  blessed: { role: "actionable", satisfies: true },
  // A question with a recorded response; answering also creates a `core.decision`.
  answered: { role: "terminal", satisfies: true },
  // Pull requests: open for review, merged into main, or abandoned. Work hexes are `merged` too,
  // once their pull request is.
  pull_requested: { role: "active", satisfies: false },
  merged: { role: "terminal", satisfies: true },
  closed: { role: "terminal", satisfies: false },
  // Ideas: a person is still writing it, or wants it designed. Both are a person's call.
  draft: { role: "waiting", satisfies: false },
  published: { role: "actionable", satisfies: true },
  // Facts: the statement holds, or it no longer does (kept for the record). Neither is work.
  known: { role: "terminal", satisfies: true },
  retired: { role: "terminal", satisfies: false },
  // Repository seeds: offered to fork from (or `retired`, no longer offered). Not work.
  available: { role: "actionable", satisfies: true },
  // Agent instances: a session that is reporting what it does, or one that has stopped. Not work.
  running: { role: "active", satisfies: false },
  ended: { role: "terminal", satisfies: false },
};

/** Statuses that are a person's approval or a person's idea, so agents (over MCP) may not set them. */
export const PEOPLE_ONLY: readonly Status[] = ["blessed", "draft", "published"];

/** Statuses that only pull requests set: opening one, or merging it. Never set by hand. */
export const DERIVED: readonly Status[] = ["in_review", "merged"];

/** Statuses that can only be set together with a `response`. */
export const REQUIRES_RESPONSE: readonly Status[] = ["answered"];

export interface KindWorkflow {
  /** The statuses this kind allows, in lifecycle order. */
  statuses: readonly Status[];
  /** Where a `blocked` hex goes once its dependencies are satisfied; null to stay put. */
  promoteTo: Status | null;
}

/**
 * Work (story, substory, bug and custom kinds) moves through its pull requests: `in_review`
 * when one is opened, `merged` when it is merged. `done` is for work that never had a branch.
 */
export const DEFAULT_WORKFLOW: KindWorkflow = {
  statuses: ["blocked", "ready", "in_progress", "in_review", "merged", "done"],
  promoteTo: "ready",
};

/** Planning and structure: checked by hand, with no pull request of their own. */
const PLANNING_WORKFLOW: KindWorkflow = {
  statuses: ["blocked", "ready", "in_progress", "verified", "done"],
  promoteTo: "ready",
};

/** Kinds whose lifecycle differs from `DEFAULT_WORKFLOW`. */
export const KIND_WORKFLOWS: Readonly<Record<string, KindWorkflow>> = {
  "core.project": PLANNING_WORKFLOW,
  "core.epic": PLANNING_WORKFLOW,
  "core.gate": PLANNING_WORKFLOW,
  "core.decision": PLANNING_WORKFLOW,
  // Blessing is an approval, so designs and specs are never promoted to it automatically.
  "core.design": { statuses: ["blocked", "in_progress", "blessed", "done"], promoteTo: null },
  "core.spec": { statuses: ["blocked", "in_progress", "blessed", "done"], promoteTo: null },
  "core.question": {
    statuses: ["blocked", "ready", "in_progress", "answered"],
    promoteTo: "ready",
  },
  // Written and moved only by people: drafted, published to be designed, closed.
  "core.idea": { statuses: ["draft", "published", "done"], promoteTo: null },
  // No `blocked`: a fact is never held back by the hexes it is about.
  "core.fact": { statuses: ["known", "retired"], promoteTo: null },
  // Shared across projects; never blocked by anything.
  "core.seed": { statuses: ["available", "retired"], promoteTo: null },
  // Only ever created by opening a PR, so never blocked or promoted.
  "core.pull_request": { statuses: ["pull_requested", "merged", "closed"], promoteTo: null },
  // A running agent session; created and moved by the session itself, never blocked.
  "core.agent_instance": { statuses: ["running", "ended"], promoteTo: null },
};

export function workflowOf(kind: string): KindWorkflow {
  return KIND_WORKFLOWS[kind] ?? DEFAULT_WORKFLOW;
}

export function allowedStatuses(kind: string): readonly Status[] {
  return workflowOf(kind).statuses;
}

/** The status a new hex gets when none is given: `blocked` if its kind has it, else its first. */
export function defaultStatus(kind: string): Status {
  const statuses = allowedStatuses(kind);
  return statuses.includes("blocked") ? "blocked" : statuses[0]!;
}

/**
 * Whether a kind waits on its dependencies. A kind with no `blocked` status (an idea) is never
 * held back by them: it can't be demoted, so it is actionable whatever they are.
 */
export function waitsOnDependencies(kind: string): boolean {
  return workflowOf(kind).statuses.includes("blocked");
}

export function roleOf(status: Status): StatusRole {
  return STATUS_INFO[status].role;
}

export function satisfies(status: Status): boolean {
  return STATUS_INFO[status].satisfies;
}

/** `core.*` kinds that Studio knows how to lay out. Custom kinds are allowed too. */
export const CORE_KINDS = [
  "idea",
  "project",
  "design",
  "spec",
  "decision",
  "gate",
  "epic",
  "story",
  "substory",
  "bug",
  "question",
  "fact",
  "pull_request",
  "agent_instance",
] as const;

/** The data-file schema written by this version: per-project folders under ~/.hx/projects. */
export const SCHEMA_VERSION = "2";
/** Project meta keys: the schema version of its data file, and its git working tree. */
export const SCHEMA_VERSION_KEY = "schema_version";
export const REPO_PATH_KEY = "repo_path";

/**
 * A repository seed: a git repository that projects can be forked from, shared by every project
 * on the machine and kept in `~/.hx/seeds/data.json`, outside any project.
 */
export const SEED_KIND = "core.seed";
export const SEED_PREFIX = "seed";
/** A seed's description should let an agent judge fit at a glance: warn past this many characters. */
export const SEED_DESCRIPTION_LIMIT = 600;
export const SEED_GIT_URL_KEY = "git_url";
export const SEED_BRANCH_KEY = "branch";
/** Project meta key: the seed (`hx-seed-…`) its repository was forked from. */
export const REPO_REF_KEY = "repo_ref_hx";

/**
 * An agent instance: one running session of an AI agent, created and updated through the
 * `report_agent_status` MCP tool. Its `description` says what it is doing right now.
 */
export const AGENT_KIND = "core.agent_instance";
/** Agent meta: the model it runs on (`Opus-5-5`, `GPT-6.2-Astra`, …). */
export const AGENT_MODEL_KEY = "model";
/** Agent meta: the hexes it is working on, one id per line. */
export const AGENT_WORKING_ON_KEY = "working_on";
/** Agent meta: when it ended, as an ISO time. */
export const AGENT_ENDED_AT_KEY = "ended_at";
/**
 * The least time between two reports from one agent. Reports ride along with the agent's work
 * calls, never on their own, since each step of its own re-reads the agent's whole context.
 */
export const AGENT_REPORT_GAP_MS = 20_000;
/** A running agent with no report for this long is shown as quiet: it may be on a long step. */
export const AGENT_QUIET_AFTER_MS = 60_000;
/** A running agent with no report for this long is taken to have ended when it last reported. */
export const AGENT_GONE_AFTER_MS = 10 * 60_000;
/** An agent instance is deleted this long after it ended. */
export const AGENT_KEEP_ENDED_MS = 24 * 60 * 60_000;

/** Kept off projects: old v1 files may still hold Studio's own `studio.*` hexes. */
export const STUDIO_PREFIX = "studio";

export const HEX_ID_RE = /^hx-([a-z0-9]+(?:-[a-z0-9]+)*)-([0-9a-f]{3,})$/;
