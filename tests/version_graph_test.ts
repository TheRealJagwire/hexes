import { assertEquals } from "@std/assert";
import {
  assignLanes,
  type LogCommit,
  mergedBranchName,
  nameBranches,
  parseLog,
} from "../src/shared/history.ts";
import { legendOf, toGraphCommits } from "../src/client/lib/version-graph.ts";
import { createApp } from "../src/server/app.ts";
import { fixture, git, initRepo } from "./helpers.ts";

const c = (sha: string, ...parents: string[]): LogCommit => ({
  sha,
  parents,
  subject: sha,
  author: "A",
  at: 0,
  branches: [],
  tags: [],
});

Deno.test("main runs down lane 0 and a merged branch takes the next lane", () => {
  // m3 merges f2 (f2 → f1 → m1); main is m3 → m2 → m1.
  const lanes = assignLanes(
    [c("m3", "m2", "f2"), c("f2", "f1"), c("m2", "m1"), c("f1", "m1"), c("m1")],
    "m3",
  );
  assertEquals(lanes.map((x) => [x.sha, x.lane]), [
    ["m3", 0],
    ["f2", 1],
    ["m2", 0],
    ["f1", 1],
    ["m1", 0],
  ]);
});

Deno.test("a branch ahead of main never takes main's lane, and freed lanes are reused", () => {
  const lanes = assignLanes(
    [c("x2", "x1"), c("x1", "m2"), c("m2", "m1"), c("y1", "m1"), c("m1")],
    "m2",
  );
  assertEquals(lanes.map((x) => x.lane), [1, 1, 0, 1, 0]);
});

Deno.test("git log output is read into commits with branches and tags", () => {
  const out = [
    [
      "a1",
      "p1 p2",
      "Ryan B",
      "1700000000",
      "HEAD -> main, origin/main, origin/HEAD, tag: v1",
      "Merge",
    ],
    ["p1", "", "Ryan B", "1699999000", "", "Init, with a comma"],
  ].map((f) => f.join("\x1f") + "\x1e").join("\n");
  const [a, p] = parseLog(out);
  assertEquals(a!.parents, ["p1", "p2"]);
  assertEquals([a!.branches, a!.tags, a!.at], [["main", "origin/main"], ["v1"], 1700000000000]);
  assertEquals([p!.parents, p!.subject], [[], "Init, with a comma"]);
});

Deno.test("the history endpoint lays out the project repository", async () => {
  const f = await fixture();
  try {
    await initRepo(f.dir);
    await git(f.dir, "switch", "-q", "-c", "feature");
    await Deno.writeTextFile(`${f.dir}/f.txt`, "f\n");
    await git(f.dir, "add", "f.txt");
    await git(f.dir, "commit", "-q", "-m", "Feature work");
    await git(f.dir, "switch", "-q", "main");
    await git(f.dir, "merge", "-q", "--no-ff", "feature", "-m", "Merge feature");
    await git(f.dir, "tag", "v1");

    const res = await createApp(f.service).request(`/api/projects/${f.projectId}/history`, {
      headers: { host: "localhost:8000" },
    });
    assertEquals(res.status, 200);
    const h = await res.json();
    assertEquals(h.mainBranch, "main");
    assertEquals(h.truncated, false);
    assertEquals(
      h.commits.map((x: { subject: string; lane: number }) => [x.subject, x.lane]),
      [["Merge feature", 0], ["Feature work", 1], ["init", 0]],
    );
    assertEquals([h.commits[0].branches, h.commits[0].tags], [["main"], ["v1"]]);
    assertEquals(h.head, h.commits[0].sha);

    const rows = toGraphCommits(h);
    assertEquals([rows[0]!.head, rows[0]!.refs, rows[0]!.author], [true, ["main", "v1"], "TE"]);
  } finally {
    await f.cleanup();
  }
});

Deno.test("each commit is named after its branch, merged ones from the merge subject", () => {
  const named = nameBranches(
    assignLanes(
      [
        { ...c("m3", "m2", "f2"), subject: "Merge hx/feat: Feature" },
        c("f2", "f1"),
        c("m2", "m1", "g1"),
        { ...c("g1", "m1"), branches: ["live"] },
        c("f1", "m1"),
        c("m1"),
      ],
      "m3",
    ),
    "main",
  );
  assertEquals(named.map((x) => [x.sha, x.branch]), [
    ["m3", "main"],
    ["f2", "hx/feat"],
    ["m2", "main"],
    ["g1", "live"],
    ["f1", "hx/feat"],
    ["m1", "main"],
  ]);
  assertEquals(mergedBranchName("Merge branch 'feature/x' into main"), "feature/x");
  assertEquals(mergedBranchName("Merge pull request #12 from someone/fix-it"), "someone/fix-it");
  assertEquals(mergedBranchName("Add a thing"), null);

  const legend = legendOf({ commits: named, mainBranch: "main", head: null, truncated: false });
  // live overlaps hx/feat, so it takes a third lane and color.
  assertEquals(legend.map((e) => [e.lane, e.branches]), [
    [0, ["main"]],
    [1, ["hx/feat"]],
    [2, ["live"]],
  ]);
});
