import {
  type Status,
  WF_ELAPSED_KEY,
  WF_ENDED_AT_KEY,
  WF_STARTED_AT_KEY,
  WORKFLOW_INSTANCE_KIND,
  WORKFLOW_ITEM_INSTANCE_KIND,
  WORKFLOW_ITEM_KIND,
  WORKFLOW_KIND,
} from "./constants.ts";
import type { Hex } from "./schemas.ts";

/** The four workflow kinds: definitions and the instances that track hexes through them. */
export const WORKFLOW_KINDS: ReadonlySet<string> = new Set([
  WORKFLOW_KIND,
  WORKFLOW_ITEM_KIND,
  WORKFLOW_INSTANCE_KIND,
  WORKFLOW_ITEM_INSTANCE_KIND,
]);

export function isWorkflowKind(kind: string): boolean {
  return WORKFLOW_KINDS.has(kind);
}

/** One step of a workflow, as written in its file. */
export interface WorkflowStepDefinition {
  /** Its name within the workflow: lowercase letters, digits, `-` and `_`. Keeps its history. */
  key: string;
  title: string;
  description: string;
  /** The statuses of a tracked hex that put it in this step. */
  statuses: Status[];
  /** Time in this step is spent waiting (on dependencies, a person, a review), not worked. */
  waiting: boolean;
}

/** A workflow as written in `.hx/workflows/<slug>.json`, or built in. */
export interface WorkflowDefinition {
  /** The file name without `.json`; a repository file overrides the built-in with its slug. */
  slug: string;
  title: string;
  description: string;
  /** The kinds whose hexes it tracks. Empty turns it off (useful to switch off a built-in). */
  kinds: string[];
  steps: WorkflowStepDefinition[];
  /** `builtin`, or the file it was read from. */
  source: string;
}

const step = (
  key: string,
  title: string,
  statuses: Status[],
  waiting: boolean,
  description: string,
): WorkflowStepDefinition => ({ key, title, description, statuses, waiting });

/** Workflows every project has unless its repository overrides them by slug. */
export const BUILTIN_WORKFLOWS: readonly WorkflowDefinition[] = [
  {
    slug: "work",
    title: "Work",
    description: "A story, substory or bug from waiting on its dependencies to merged.",
    kinds: ["core.story", "core.substory", "core.bug"],
    source: "builtin",
    steps: [
      step(
        "waiting",
        "Waiting on dependencies",
        ["blocked"],
        true,
        "Held back by unfinished hexes.",
      ),
      step("queued", "Ready to pick up", ["ready"], true, "Nothing in the way; nobody on it yet."),
      step("building", "Being built", ["in_progress"], false, "Someone is working on it."),
      step("review", "In review", ["in_review"], true, "A pull request is open for review."),
    ],
  },
  {
    slug: "design",
    title: "Design",
    description: "A design or spec from waiting, through writing and blessing, to broken down.",
    kinds: ["core.design", "core.spec"],
    source: "builtin",
    steps: [
      step(
        "waiting",
        "Waiting on dependencies",
        ["blocked"],
        true,
        "Held back by unfinished hexes.",
      ),
      step(
        "writing",
        "Being written",
        ["in_progress"],
        false,
        "Written, until a person blesses it.",
      ),
      step("breakdown", "Being broken down", ["blessed"], false, "Blessed; turning it into work."),
    ],
  },
  {
    slug: "question",
    title: "Question",
    description: "A question from waiting on its dependencies to answered.",
    kinds: ["core.question"],
    source: "builtin",
    steps: [
      step(
        "waiting",
        "Waiting on dependencies",
        ["blocked"],
        true,
        "Held back by unfinished hexes.",
      ),
      step("unanswered", "Waiting for an answer", ["ready"], true, "Nobody has taken it up yet."),
      step(
        "answering",
        "Being answered",
        ["in_progress"],
        false,
        "Someone is working out the answer.",
      ),
    ],
  },
];

/** A time kept in meta as ISO, or null when absent or unreadable. */
export function metaTime(hex: Pick<Hex, "meta">, key: string): number | null {
  const t = Date.parse(hex.meta?.[key] ?? "");
  return Number.isFinite(t) ? t : null;
}

/** When an item instance (or workflow instance) started: `meta.started_at`, else its creation. */
export function startedAt(hex: Pick<Hex, "meta" | "createdAtTimeInMs">): number {
  return metaTime(hex, WF_STARTED_AT_KEY) ?? hex.createdAtTimeInMs;
}

/** How long an item instance has taken: until it ended, or until `now` while it runs. */
export function elapsedMs(
  hex: Pick<Hex, "meta" | "createdAtTimeInMs" | "status">,
  now: number,
): number {
  const recorded = Number(hex.meta?.[WF_ELAPSED_KEY]);
  if (hex.status === "ended" && Number.isFinite(recorded)) return recorded;
  const end = hex.status === "ended" ? metaTime(hex, WF_ENDED_AT_KEY) ?? now : now;
  return Math.max(0, end - startedAt(hex));
}

/** The mean of finished durations, or null with none to go on. */
export function average(durations: readonly number[]): number | null {
  if (!durations.length) return null;
  return Math.round(durations.reduce((a, b) => a + b, 0) / durations.length);
}

/**
 * Elapsed time over the step's average: 1 is a usual pace, 2 twice as long as usual. Null while
 * there is no average yet (or it is zero).
 */
export function paceRatio(elapsed: number, averageMs: number | null): number | null {
  if (averageMs === null || averageMs <= 0) return null;
  return Math.round((elapsed / averageMs) * 100) / 100;
}
