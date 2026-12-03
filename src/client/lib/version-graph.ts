import type { VersionHistory } from "../../shared/views.ts";
import { type GraphCommit, LANES } from "../components/GitGraph.tsx";
import { relativeTime } from "./format.ts";

/** The graph's drawing width; the SVG scales to the page from it. */
export const GRAPH_WIDTH = 1000;
/** Room GitGraph keeps at the right for the author dot and the time. */
const RIGHT = 120;
/** Monospace pill text width and padding, as GitGraph measures them. */
const MONO_CHAR = 7.2;
/** A rough width of one character of the 14px message text. */
const TEXT_CHAR = 7.4;

/** "Ryan B" → "RB". */
function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const letters = parts.length > 1 ? parts[0]![0]! + parts.at(-1)![0]! : name.slice(0, 2);
  return letters.toUpperCase();
}

/** Turns the server's history into GitGraph rows, cutting messages to the room left. */
export function toGraphCommits(history: VersionHistory, now = Date.now()): GraphCommit[] {
  const maxLane = history.commits.reduce((m, c) => Math.max(m, c.lane), 0);
  const textX = 30 + maxLane * 26 + 110;
  return history.commits.map((c) => {
    const refs = [...c.branches, ...c.tags];
    const pills = refs.reduce((w, r) => w + r.length * MONO_CHAR + 24, 0);
    const room = Math.max(12, Math.floor((GRAPH_WIDTH - RIGHT - textX - pills) / TEXT_CHAR));
    const message = c.subject.length > room ? `${c.subject.slice(0, room - 1)}…` : c.subject;
    return {
      id: c.sha,
      hash: c.sha.slice(0, 7),
      lane: c.lane,
      message,
      parents: c.parents,
      ...(refs.length ? { refs } : {}),
      ...(refs.length && !c.branches.length ? { tag: true } : {}),
      ...(c.sha === history.head ? { head: true } : {}),
      author: initials(c.author),
      time: relativeTime(c.at, now),
    };
  });
}

/** One entry of the version graph's key: a lane color and the branches drawn in it. */
export interface LegendEntry {
  /** A lane drawn in this color, for `laneColor`. */
  lane: number;
  /** Branch names, newest first; the branch acting as main leads its entry. */
  branches: string[];
  /** Commits in this color whose branch the history doesn't name. */
  unnamed: number;
}

/**
 * The key for the version graph: one entry per color in use, in lane order. Colors repeat once
 * there are more lanes than colors, and lanes are reused after a branch merges, so one color can
 * stand for several branches.
 */
export function legendOf(history: VersionHistory): LegendEntry[] {
  const byColor = new Map<number, LegendEntry>();
  for (const c of history.commits) {
    const color = c.lane % LANES.length;
    let entry = byColor.get(color);
    if (!entry) byColor.set(color, entry = { lane: color, branches: [], unnamed: 0 });
    if (!c.branch) entry.unnamed++;
    else if (!entry.branches.includes(c.branch)) entry.branches.push(c.branch);
  }
  const main = history.mainBranch;
  for (const entry of byColor.values()) {
    const i = main ? entry.branches.indexOf(main) : -1;
    if (i > 0) entry.branches.unshift(...entry.branches.splice(i, 1));
  }
  return [...byColor.values()].sort((a, b) => a.lane - b.lane);
}
