import type { VersionHistory } from "../../shared/views.ts";
import type { GraphCommit } from "../components/GitGraph.tsx";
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
