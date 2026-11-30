/** One commit as `git log` gives it, before it is placed in a lane. */
export interface LogCommit {
  sha: string;
  /** Parent shas; the first is the first parent. */
  parents: string[];
  subject: string;
  author: string;
  /** Commit time, ms since the epoch. */
  at: number;
  /** Branch names pointing here (local, then remote). */
  branches: string[];
  /** Tag names pointing here. */
  tags: string[];
}

/** A commit placed in a lane of the version graph. */
export interface HistoryCommit extends LogCommit {
  /** Column in the graph: 0 is the branch acting as main. */
  lane: number;
}

/**
 * Places commits (newest first, in topological order) in lanes so every line runs down its own
 * column until it reaches its commit. Lane 0 is kept for `mainSha`'s first-parent line, so main
 * runs straight down the left edge; other branches take the lowest free lane.
 */
export function assignLanes(commits: LogCommit[], mainSha?: string | null): HistoryCommit[] {
  // lanes[i] is the sha the line in column i is heading for, or null when the column is free.
  const lanes: (string | null)[] = mainSha ? [mainSha] : [];
  const free = () => {
    const i = lanes.indexOf(null, mainSha ? 1 : 0);
    if (i >= 0) return i;
    lanes.push(null);
    return lanes.length - 1;
  };
  return commits.map((c) => {
    let lane = lanes.indexOf(c.sha);
    if (lane < 0) lane = free();
    // Every other line heading here ends here.
    for (let i = 0; i < lanes.length; i++) if (lanes[i] === c.sha) lanes[i] = null;
    const [first, ...merged] = c.parents;
    lanes[lane] = first ?? null;
    for (const p of merged) if (!lanes.includes(p)) lanes[free()] = p;
    while (lanes.length > 1 && lanes[lanes.length - 1] === null) lanes.pop();
    return { ...c, lane };
  });
}

const FIELD = "\x1f";
const RECORD = "\x1e";

/** The `git log --format` that `parseLog` reads. */
export const LOG_FORMAT = ["%H", "%P", "%an", "%ct", "%D", "%s"].join("%x1f") + "%x1e";

/** Reads `git log --format=LOG_FORMAT` output. */
export function parseLog(out: string): LogCommit[] {
  return out.split(RECORD).map((r) => r.replace(/^\n/, "")).filter(Boolean).map((r) => {
    const [sha = "", parents = "", author = "", ct = "0", decorations = "", subject = ""] = r
      .split(FIELD);
    const branches: string[] = [];
    const tags: string[] = [];
    for (let d of decorations.split(", ").filter(Boolean)) {
      if (d === "HEAD" || d.endsWith("/HEAD")) continue;
      d = d.replace(/^HEAD -> /, "");
      if (d.startsWith("tag: ")) tags.push(d.slice(5));
      else branches.push(d);
    }
    return {
      sha,
      parents: parents.split(" ").filter(Boolean),
      author,
      at: Number(ct) * 1000,
      branches,
      tags,
      subject,
    };
  });
}
