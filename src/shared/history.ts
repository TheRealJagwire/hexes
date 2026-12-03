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
  /** The branch this commit was made on, as far as the history tells; null when it can't. */
  branch?: string | null;
}

/** The branch a merge commit's subject names: `Merge branch 'x'`, `Merge x: …`, `… from x`. */
export function mergedBranchName(subject: string): string | null {
  const pr = /^Merge pull request #\d+ from (\S+)/.exec(subject);
  if (pr) return pr[1]!;
  const m = /^Merge (?:remote-tracking )?(?:branch )?'?([^'\s:]+)'?/.exec(subject);
  return m ? m[1]! : null;
}

/**
 * Names the branch each placed commit (newest first) was made on. Lane 0 is `mainBranch`. In other
 * lanes a line of commits takes the name of the local branch at its top, else the branch its merge
 * commit names, and each commit below passes its name down its first-parent line.
 */
export function nameBranches(
  commits: HistoryCommit[],
  mainBranch: string | null,
): HistoryCommit[] {
  const names = new Map<string, string | null>();
  // The merge that brought each commit in as a non-first parent, and each commit's first-parent
  // child in the same lane: both are newer, so already named when the commit is reached.
  const mergedBy = new Map<string, string>();
  const childInLane = new Map<string, string>();
  const lanes = new Map(commits.map((c) => [c.sha, c.lane]));
  for (const c of commits) {
    c.parents.forEach((p, k) => {
      if (k > 0) mergedBy.set(p, c.subject);
      else if (lanes.get(p) === c.lane && !childInLane.has(p)) childInLane.set(p, c.sha);
    });
  }
  return commits.map((c) => {
    let name: string | null;
    if (c.lane === 0 && mainBranch) name = mainBranch;
    else {
      const child = childInLane.get(c.sha);
      const local = c.branches.find((b) => !b.includes("/") || b.startsWith("hx/")) ??
        c.branches.find((b) => !b.startsWith("origin/"));
      const merge = mergedBy.get(c.sha);
      name = local ?? (child ? names.get(child) ?? null : null) ??
        (merge ? mergedBranchName(merge) : null) ?? c.branches[0] ?? null;
    }
    names.set(c.sha, name);
    return { ...c, branch: name };
  });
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
