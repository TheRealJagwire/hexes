import {
  allowedStatuses,
  DERIVED,
  REQUIRES_RESPONSE,
  type Status,
} from "../../shared/constants.ts";
import { FACT_KIND, IDEA_KIND } from "../../shared/graph.ts";

/** Full class strings so Tailwind can see them. */
export const PILL: Record<Status, string> = {
  ready: "text-ready bg-ready-bg",
  blessed: "text-blessed bg-blessed-bg",
  in_progress: "text-accent bg-accent-bg",
  in_review: "text-accent bg-accent-bg",
  verified: "text-verified bg-verified-bg",
  blocked: "text-blocked bg-blocked-bg",
  done: "text-muted bg-line-soft",
  known: "text-muted bg-line-soft",
  answered: "text-muted bg-line-soft",
  pull_requested: "text-accent bg-accent-bg",
  merged: "text-verified bg-verified-bg",
  closed: "text-muted bg-line-soft",
  retired: "text-muted bg-line-soft",
  draft: "text-draft bg-draft-bg",
  published: "text-published bg-published-bg",
  available: "text-ready bg-ready-bg",
  running: "text-accent bg-accent-bg",
  ended: "text-muted bg-line-soft",
};

/** What a person can pick for `kind`: pull requests set `in_review` and `merged`, not people. */
function pickable(kind: string): Status[] {
  return allowedStatuses(kind).filter((s) => !DERIVED.includes(s));
}

/**
 * The statuses a person can pick for a hex of `kind`. `current` stays listed even when it can't
 * be picked (set by a pull request, or from before a workflow changed), so the picker can show it.
 */
export function statusOptions(kind: string, current?: Status): readonly Status[] {
  const options = pickable(kind);
  return current && !options.includes(current) ? [current, ...options] : options;
}

/**
 * Statuses a new hex can start in: those that need a response are set after creating it, an idea
 * always starts as a draft and a fact as known.
 */
export function createStatusOptions(kind: string): readonly Status[] {
  if (kind === IDEA_KIND) return ["draft"];
  if (kind === FACT_KIND) return ["known"];
  return pickable(kind).filter((s) => !REQUIRES_RESPONSE.includes(s));
}

export function relativeTime(ms: number, now = Date.now()): string {
  const secs = Math.max(0, Math.round((now - ms) / 1000));
  if (secs < 60) return "just now";
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  if (days < 365) return `${Math.floor(days / 30)}mo ago`;
  return `${Math.floor(days / 365)}y ago`;
}

export function dateTime(ms: number): string {
  return new Date(ms).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

export function plural(n: number, word: string): string {
  if (n === 1) return `1 ${word}`;
  if (word.endsWith("y")) return `${n} ${word.slice(0, -1)}ies`;
  return `${n} ${/[xs]$/.test(word) ? word + "es" : word + "s"}`;
}
