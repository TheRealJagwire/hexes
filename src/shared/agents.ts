import {
  AGENT_ENDED_AT_KEY,
  AGENT_GONE_AFTER_MS,
  AGENT_KEEP_ENDED_MS,
  AGENT_KIND,
  AGENT_QUIET_AFTER_MS,
  AGENT_WORKING_ON_KEY,
} from "./constants.ts";
import type { Hex } from "./schemas.ts";

/**
 * Where an agent instance stands: `running` (reported recently), `quiet` (running, but no report
 * for a while: it may be on a long step), or `ended` (it said so, or it stopped reporting long ago).
 */
export type AgentPhase = "running" | "quiet" | "ended";

export function isAgent(hex: Pick<Hex, "kind">): boolean {
  return hex.kind === AGENT_KIND;
}

/** The hexes an agent says it is working on. */
export function workingOnOf(hex: Pick<Hex, "meta">): string[] {
  return hex.meta?.[AGENT_WORKING_ON_KEY]?.split("\n").map((s) => s.trim()).filter(Boolean) ?? [];
}

/**
 * When an agent ended: the time it recorded when it said so, or its last report once it has been
 * silent for `AGENT_GONE_AFTER_MS`. Null while it still counts as running.
 */
export function endedAt(hex: Pick<Hex, "status" | "meta" | "lastUpdatedAtTimeInMs">, now: number) {
  if (hex.status === "ended") {
    const t = Date.parse(hex.meta?.[AGENT_ENDED_AT_KEY] ?? "");
    return Number.isFinite(t) ? t : hex.lastUpdatedAtTimeInMs;
  }
  return now - hex.lastUpdatedAtTimeInMs >= AGENT_GONE_AFTER_MS ? hex.lastUpdatedAtTimeInMs : null;
}

export function agentPhase(
  hex: Pick<Hex, "status" | "meta" | "lastUpdatedAtTimeInMs">,
  now: number,
): AgentPhase {
  if (endedAt(hex, now) !== null) return "ended";
  return now - hex.lastUpdatedAtTimeInMs >= AGENT_QUIET_AFTER_MS ? "quiet" : "running";
}

/** Whether an agent instance ended more than `AGENT_KEEP_ENDED_MS` ago and should be deleted. */
export function agentExpired(
  hex: Pick<Hex, "kind" | "status" | "meta" | "lastUpdatedAtTimeInMs">,
  now: number,
): boolean {
  if (!isAgent(hex)) return false;
  const ended = endedAt(hex, now);
  return ended !== null && now - ended >= AGENT_KEEP_ENDED_MS;
}
