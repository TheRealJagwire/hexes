import { assertEquals, assertRejects } from "@std/assert";
import { createApp } from "../src/server/app.ts";
import { fixture, git, initRepo } from "./helpers.ts";

const base = { description: "", requiredBy: [], dependsOn: [], meta: {} };

Deno.test("a project treats main as main until a person picks another branch", async () => {
  const f = await fixture();
  try {
    await initRepo(f.dir);
    await git(f.dir, "branch", "feature/long");
    await git(f.dir, "branch", "hx/zz-1-some-work");
    const s = f.service;
    assertEquals(await s.baseBranch(f.projectId), {
      branch: "main",
      configured: null,
      missing: false,
      branches: ["feature/long", "main"],
    });

    const picked = await s.setBaseBranch(f.projectId, "feature/long");
    assertEquals([picked.branch, picked.configured], ["feature/long", "feature/long"]);
    assertEquals((await s.getHex(f.projectId)).meta?.git_main_branch, "feature/long");
    await assertRejects(() => s.setBaseBranch(f.projectId, "nope"), Error, "no branch named");

    // Work starts from, and pull requests target, the chosen branch.
    await git(f.dir, "switch", "-q", "feature/long");
    await Deno.writeTextFile(`${f.dir}/f.txt`, "feature\n");
    await git(f.dir, "add", "f.txt");
    await git(f.dir, "commit", "-q", "-m", "feature");
    await s.setAutoMerge(f.projectId, false);
    const story = await s.createHex({
      ...base,
      projectId: f.projectId,
      kind: "core.story",
      title: "On the feature",
      status: "ready",
    });
    const started = await s.startWork(story.id);
    assertEquals(started.meta?.base_sha, await git(f.dir, "rev-parse", "feature/long"));
    await Deno.writeTextFile(`${f.dir}/s.txt`, "story\n");
    await git(f.dir, "add", "s.txt");
    await git(f.dir, "commit", "-q", "-m", "story");
    const pr = await s.openPullRequest(story.id);
    assertEquals(pr.meta?.target_branch, "feature/long");

    // A new branch is made from the current main, without switching to it.
    const made = await s.setBaseBranch(f.projectId, "release/2", true);
    assertEquals(made.branch, "release/2");
    assertEquals(
      await git(f.dir, "rev-parse", "release/2"),
      await git(f.dir, "rev-parse", "feature/long"),
    );
    await assertRejects(() => s.setBaseBranch(f.projectId, "main", true), Error, "already exists");
    await assertRejects(() => s.setBaseBranch(f.projectId, "bad..name", true), Error, "valid");

    // A chosen branch that disappears falls back to main, and says so.
    await git(f.dir, "branch", "-q", "-D", "release/2");
    const gone = await s.baseBranch(f.projectId);
    assertEquals([gone.branch, gone.missing], ["main", true]);

    // null goes back to main/master.
    const reset = await s.setBaseBranch(f.projectId, null);
    assertEquals([reset.branch, reset.configured], ["main", null]);

    const app = createApp(s);
    const res = await app.request(`/api/projects/${f.projectId}/base-branch`, {
      method: "PUT",
      headers: { host: "localhost:8000", "content-type": "application/json" },
      body: JSON.stringify({ branch: "feature/long" }),
    });
    assertEquals([res.status, (await res.json()).branch], [200, "feature/long"]);
  } finally {
    await f.cleanup();
  }
});

Deno.test("a project without a repository has no base branch to show", async () => {
  const f = await fixture();
  try {
    const v = await f.service.baseBranch(f.projectId);
    assertEquals([v.branch, v.branches], [null, []]);
  } finally {
    await f.cleanup();
  }
});
