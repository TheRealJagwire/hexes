import { assert, assertEquals, assertRejects, assertThrows } from "@std/assert";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildServer } from "../src/mcp/build.ts";
import { DomainError } from "../src/server/core/errors.ts";
import { HexService } from "../src/server/core/service.ts";
import { HexFile } from "../src/server/core/store.ts";
import { parseWorkflowFile } from "../src/server/core/workflows.ts";
import {
  WF_SUBJECT_ID_KEY,
  WORKFLOW_INSTANCE_KIND,
  WORKFLOW_ITEM_INSTANCE_KIND,
  WORKFLOW_KIND,
} from "../src/shared/constants.ts";
import { paceRatio } from "../src/shared/workflows.ts";
import { createApp } from "../src/server/app.ts";
import {
  duration,
  instancesByStep,
  kindsPhrase,
  narrateWorkflow,
  pace,
  paceFill,
  storyText,
} from "../src/client/lib/workflow.ts";
import type { CreateHexRequest } from "../src/shared/schemas.ts";
import { fixture } from "./helpers.ts";

const T0 = 1_800_000_000_000;
const MIN = 60_000;

/** A fixture whose service reads a clock the test moves by hand. */
async function timed() {
  const f = await fixture();
  const clock = { t: T0 };
  const s = new HexService(f.workspace, () => clock.t);
  const make = (req: Partial<CreateHexRequest> & Pick<CreateHexRequest, "kind" | "title">) =>
    s.createHex({
      projectId: f.projectId,
      description: "",
      status: "blocked",
      dependsOn: [],
      requiredBy: [],
      meta: {},
      ...req,
    });
  return { f, s, clock, make };
}

const file = (o: Record<string, unknown>) => JSON.stringify(o);

Deno.test("a workflow file is read, and what makes it unusable is named", () => {
  const ok = parseWorkflowFile(
    "review-heavy",
    file({
      title: "Review heavy",
      kinds: ["core.story"],
      steps: [
        { key: "doing", title: "Doing", statuses: ["in_progress"] },
        { key: "qa", title: "QA", statuses: ["in_review", "verified"], waiting: true },
      ],
    }),
    ".hx/workflows/review-heavy.json",
  );
  assertEquals(ok.definition.steps.map((s) => [s.key, s.waiting]), [["doing", false], [
    "qa",
    true,
  ]]);
  // Stories never use verified: worth a warning, not a refusal.
  assertEquals(ok.warnings.length, 1);
  assert(ok.warnings[0]!.includes("verified"), ok.warnings[0]);

  const bad = (slug: string, text: string, message: string) =>
    assertThrows(() => parseWorkflowFile(slug, text, "f"), Error, message);
  const step = { key: "a", title: "A", statuses: ["ready"] };
  bad("Bad Name", file({ title: "x", kinds: [], steps: [step] }), "file name");
  bad("x", "{", "not valid JSON");
  bad("x", file({ title: "x", kinds: [], steps: [] }), "at least one step");
  bad("x", file({ title: "x", kinds: [], steps: [step, step] }), "used twice");
  bad("x", file({ title: "x", kinds: [], steps: [step, { ...step, key: "b" }] }), "already in");
  bad("x", file({ title: "x", kinds: [], steps: [{ ...step, statuses: ["done"] }] }), "leave it");
  bad("x", file({ title: "x", kinds: ["core.workflow"], steps: [step] }), "not tracked");
  bad("x", file({ title: "x", kinds: [], steps: [step], extra: 1 }), "extra");
});

Deno.test("a story is timed through each step of its workflow, against the step's average", async () => {
  const { f, s, clock, make } = await timed();
  try {
    const first = await make({ kind: "core.story", title: "First" });
    // The project's first change loaded the built-in workflows.
    assertEquals((await s.workflows(f.projectId)).map((w) => w.slug), [
      "design",
      "question",
      "work",
    ]);
    let status = (await s.workflowStatus(first.id))!;
    assertEquals([status.slug, status.status, status.current?.key], ["work", "running", "waiting"]);
    assertEquals(status.current?.waiting, true);

    clock.t += 2 * MIN;
    await s.updateHex(first.id, { status: "ready" });
    clock.t += 3 * MIN;
    await s.updateHex(first.id, { status: "in_progress" });
    clock.t += 10 * MIN;
    await s.updateHex(first.id, { status: "done" });
    status = (await s.workflowStatus(first.id))!;
    assertEquals([status.status, status.current, status.endedAt], ["ended", null, clock.t]);
    assertEquals(status.history.map((h) => [h.key, h.elapsedMs, h.status]), [
      ["waiting", 2 * MIN, "ended"],
      ["queued", 3 * MIN, "ended"],
      ["building", 10 * MIN, "ended"],
    ]);

    // The next story has the first's times to be measured against.
    const second = await make({ kind: "core.story", title: "Second", status: "ready" });
    clock.t += MIN;
    await s.updateHex(second.id, { status: "in_progress" });
    clock.t += 15 * MIN;
    status = (await s.workflowStatus(second.id))!;
    assertEquals(status.current?.key, "building");
    assertEquals(
      [status.current?.elapsedMs, status.current?.averageMs, status.current?.samples],
      [15 * MIN, 10 * MIN, 1],
    );
    assertEquals(status.current?.ratio, 1.5);
    const work = (await s.workflows(f.projectId)).find((w) => w.slug === "work")!;
    assertEquals(
      work.steps.map((st) => [st.key, st.averageMs, st.samples]),
      [["waiting", 2 * MIN, 1], ["queued", 2 * MIN, 2], ["building", 10 * MIN, 1], [
        "review",
        null,
        0,
      ]],
    );
    assertEquals(work.running, 1);

    // Across the project, the furthest over its average comes first.
    const third = await make({ kind: "core.story", title: "Third", status: "ready" });
    clock.t += 6 * MIN;
    await s.updateHex(third.id, { status: "in_progress" });
    clock.t += MIN;
    const board = await s.workflowInstances(f.projectId);
    assertEquals(board.instances.map((i) => i.subject.id), [second.id, third.id]);
    // Second: 22 minutes building against 10; third: 1 against 10.
    assertEquals(board.instances.map((i) => i.current?.ratio), [2.2, 0.1]);

    // Reopening a finished hex picks its instance back up, in a new pass through the step.
    await s.updateHex(first.id, { status: "in_progress" });
    status = (await s.workflowStatus(first.id))!;
    assertEquals([status.status, status.current?.key, status.history.length], [
      "running",
      "building",
      4,
    ]);
    assertEquals(status.current?.averageMs, 10 * MIN, "measured against the finished pass");
  } finally {
    await f.cleanup();
  }
});

Deno.test("a hex already in a status when tracking starts is timed from its last change", async () => {
  const { f, s, clock } = await timed();
  try {
    // Written before workflows existed: straight into the data file, ready since T0.
    const id = f.projectId.replace(/-[0-9a-f]+$/, "-abc");
    await new HexFile(f.dir).mutate((hexes) => {
      hexes.push({
        id,
        title: "Old",
        description: "",
        kind: "core.story",
        status: "ready",
        createdAtTimeInMs: T0 - MIN,
        lastUpdatedAtTimeInMs: T0,
      });
    });
    assertEquals(await s.workflowStatus(id), null, "nothing changed yet");
    clock.t += 5 * MIN;
    await s.setMeta(f.projectId, "note", "any change");
    clock.t += MIN;
    const status = (await s.workflowStatus(id))!;
    assertEquals([status.current?.key, status.current?.startedAt], ["queued", T0]);
    assertEquals(status.current?.elapsedMs, 6 * MIN);
  } finally {
    await f.cleanup();
  }
});

Deno.test("workflow hexes stay out of the way of the work they track", async () => {
  const { f, s, make } = await timed();
  try {
    const story = await make({ kind: "core.story", title: "Visible", status: "ready" });
    const ready = await s.ready(f.projectId);
    assertEquals(ready.map((h) => h.id), [story.id], "definitions are never ready");
    assertEquals((await s.search({ projectId: f.projectId })).map((h) => h.kind).sort(), [
      "core.project",
      "core.story",
    ]);
    const instances = await s.search({ kind: WORKFLOW_INSTANCE_KIND });
    assertEquals(instances.length, 1, "found when asked for by kind");
    const graph = await s.projectGraph(f.projectId);
    assertEquals(graph.nodes.map((n) => n.kind).sort(), ["core.project", "core.story"]);
    assertEquals((await s.hexView(story.id)).dependedOnBy, []);
    assertEquals((await s.hexView(f.projectId)).deleteImpact.projectHexes, 2);

    await assertRejects(() => make({ kind: WORKFLOW_KIND, title: "x" }), DomainError, "sync");
    await assertRejects(
      () => s.updateHex(instances[0]!.id, { status: "ended" }),
      DomainError,
      "kept by Studio",
    );
    await assertRejects(() => s.deleteHex(instances[0]!.id), DomainError, "kept by Studio");

    // Deleting the story takes its tracking with it.
    await s.deleteHex(story.id);
    assertEquals(await s.search({ kind: WORKFLOW_INSTANCE_KIND }), []);
    assertEquals(await s.search({ kind: WORKFLOW_ITEM_INSTANCE_KIND }), []);
  } finally {
    await f.cleanup();
  }
});

Deno.test("a repository's workflow files override the built-ins and keep their history", async () => {
  const { f, s, clock, make } = await timed();
  const dir = `${f.dir}/.hx/workflows`;
  try {
    const story = await make({ kind: "core.story", title: "Tracked", status: "ready" });
    const queued = (await s.workflowStatus(story.id))!.current!;
    await Deno.mkdir(dir, { recursive: true });
    await Deno.writeTextFile(
      `${dir}/work.json`,
      file({
        title: "Our work",
        kinds: ["core.story", "core.bug"],
        steps: [
          { key: "queued", title: "Up next", statuses: ["blocked", "ready"], waiting: true },
          { key: "building", title: "Building", statuses: ["in_progress", "in_review"] },
        ],
      }),
    );
    await Deno.writeTextFile(`${dir}/broken.json`, "{");
    await Deno.writeTextFile(
      `${dir}/spike.json`,
      file({ title: "Spike", kinds: [], steps: [{ key: "go", title: "Go", statuses: ["ready"] }] }),
    );
    clock.t += MIN;
    const synced = await s.syncWorkflows(f.projectId);
    assertEquals(synced.warnings.length, 1);
    assert(synced.warnings[0]!.startsWith(".hx/workflows/broken.json:"), synced.warnings[0]);
    const work = synced.workflows.find((w) => w.slug === "work")!;
    assertEquals([work.title, work.source], ["Our work", ".hx/workflows/work.json"]);
    assertEquals(work.steps.map((st) => [st.key, st.status]), [
      ["queued", "available"],
      ["building", "available"],
      ["waiting", "retired"],
      ["review", "retired"],
    ]);
    // Same key, same step: the story is still in its first pass through it.
    let status = (await s.workflowStatus(story.id))!;
    assertEquals([status.current?.id, status.current?.title], [queued.id, "Up next"]);

    // meta.workflow moves a hex onto another workflow, ending the one it was in.
    await s.setMeta(story.id, "workflow", "spike");
    status = (await s.workflowStatus(story.id))!;
    assertEquals([status.slug, status.current?.key], ["spike", "go"]);
    const ended = (await s.workflowInstances(f.projectId, true)).instances
      .filter((i) => i.status === "ended");
    assertEquals(ended.map((i) => i.slug), ["work"]);

    // A file that stops being readable keeps what was loaded from it; a removed one retires it.
    await Deno.writeTextFile(`${dir}/spike.json`, "nope");
    await Deno.remove(`${dir}/work.json`);
    const again = await s.syncWorkflows(f.projectId);
    const bySlug = Object.fromEntries(again.workflows.map((w) => [w.slug, w]));
    assertEquals(bySlug.spike?.status, "available");
    assertEquals([bySlug.work?.title, bySlug.work?.source], ["Work", "builtin"]);
    assertEquals(bySlug.work?.steps.find((st) => st.key === "queued")?.status, "available");
  } finally {
    await f.cleanup();
  }
});

Deno.test("workflows over MCP: list, sync and status", async () => {
  const { f, s, make } = await timed();
  const [clientT, serverT] = InMemoryTransport.createLinkedPair();
  await buildServer(s).connect(serverT);
  const client = new Client({ name: "test", version: "0" });
  await client.connect(clientT);
  const call = async (name: string, args: Record<string, unknown>) => {
    const res = await client.callTool({ name, arguments: args });
    const text = (res.content as { text: string }[])[0]!.text;
    return res.isError ? text : JSON.parse(text);
  };
  try {
    const design = await make({ kind: "core.design", title: "Plan", status: "in_progress" });
    const list = await call("list_workflows", { project_id: f.projectId });
    assertEquals(list.map((w: { slug: string }) => w.slug), ["design", "question", "work"]);
    const status = await call("get_workflow_status", { id: design.id });
    assertEquals([status.slug, status.current.key], ["design", "writing"]);
    assertEquals(status.subject.id, design.id);
    const byInstance = await call("get_workflow_status", { id: status.current.id });
    assertEquals(byInstance.id, status.id);
    const untracked = await call("get_workflow_status", { id: f.projectId });
    assertEquals(untracked.instance, null);
    const synced = await call("sync_workflows", { project_id: f.projectId });
    assertEquals(synced.warnings, []);
    const board = await call("get_workflow_instances", { project_id: f.projectId });
    assertEquals(board.instances.length, 1);
    assertEquals(board.instances[0].subject.id, design.id);
    const refused = await call("create_hex", {
      project_id: f.projectId,
      kind: "core.workflow_instance",
      title: "x",
    });
    assert(typeof refused === "string" && refused.includes("sync_workflows"), refused);
    const [inst] = await s.search({ kind: WORKFLOW_INSTANCE_KIND });
    assertEquals((await s.getHex(inst!.id)).meta?.[WF_SUBJECT_ID_KEY], design.id);
  } finally {
    await client.close();
    await f.cleanup();
  }
});

Deno.test("pace is elapsed over the average, with none until there is an average", () => {
  assertEquals(paceRatio(30, 20), 1.5);
  assertEquals(paceRatio(30, null), null);
  assertEquals(paceRatio(30, 0), null);
});

Deno.test("workflow times and steps read as plain words", () => {
  assertEquals(
    [duration(45_000), duration(12 * MIN), duration(130 * MIN), duration(60 * MIN)],
    ["45s", "12m", "2h 10m", "1h"],
  );
  assertEquals(duration(76 * 60 * MIN), "3d 4h");
  assertEquals(pace(1.5), { label: "1.5× usual", tone: "over" });
  assertEquals(pace(0.25), { label: "25% of usual", tone: "under" });
  assertEquals(pace(null).tone, "none");
  assertEquals([paceFill(0.4), paceFill(3), paceFill(null)], [0.4, 1, 0]);
  assertEquals(kindsPhrase(["core.story", "core.substory", "core.bug"]), "story, substory or bug");

  const step = (id: string, waiting: boolean, status: "available" | "retired" = "available") => ({
    id,
    key: id,
    title: id.toUpperCase(),
    description: "",
    statuses: ["in_progress" as const],
    waiting,
    status,
    averageMs: id === "a" ? 2 * 60 * MIN : null,
    samples: id === "a" ? 3 : 0,
  });
  const wf = {
    id: "w",
    slug: "w",
    title: "W",
    description: "",
    source: "builtin",
    kinds: ["core.epic"],
    status: "available" as const,
    steps: [step("a", true), step("b", false), step("gone", false, "retired")],
    running: 0,
  };
  assertEquals(narrateWorkflow(wf).map((l) => [l.lead, l.text, l.aside]), [
    ["When", "an epic is open", undefined],
    ["Wait", "A, while in progress", "usually 2h · 3 passes"],
    ["Work", "B, while in progress", "no finished passes yet"],
    ["Then", "finished, once it is done, merged or closed", undefined],
  ]);
  assert(storyText(wf).startsWith("W\n\nWhen an epic is open\nWait A"));

  const inst = (id: string, itemId: string | null, ratio: number | null) => ({
    id,
    workflowId: "w",
    slug: "w",
    workflowTitle: "W",
    subject: { id, title: id, kind: "core.epic", status: "in_progress" as const },
    status: "running" as const,
    startedAt: 0,
    endedAt: null,
    current: itemId
      ? {
        id: `${id}-p`,
        itemId,
        key: itemId,
        title: itemId,
        waiting: false,
        status: "running" as const,
        startedAt: 0,
        endedAt: null,
        elapsedMs: 1,
        averageMs: null,
        samples: 0,
        ratio,
      }
      : null,
    history: [],
  });
  const byStep = instancesByStep(wf, [
    inst("slow", "a", 2),
    inst("fresh", "a", null),
    inst("quick", "a", 0.5),
    inst("between", null, null),
  ]);
  assertEquals(byStep.get("a")?.map((i) => i.id), ["slow", "quick", "fresh"]);
  assertEquals(byStep.get("b"), []);
});

Deno.test("the API serves workflows, a project's instances and one hex's place", async () => {
  const { f, s, make } = await timed();
  const app = createApp(s);
  const get = async (path: string, method = "GET") => {
    const res = await app.request(`/api${path}`, { method, headers: { host: "localhost:8000" } });
    return { status: res.status, body: await res.json() };
  };
  try {
    const story = await make({ kind: "core.story", title: "Via HTTP", status: "in_progress" });
    const list = await get(`/projects/${f.projectId}/workflows`);
    assertEquals(list.status, 200);
    assertEquals(list.body.map((w: { slug: string }) => w.slug), ["design", "question", "work"]);
    const board = await get(`/projects/${f.projectId}/workflow-instances`);
    assertEquals(board.body.instances[0].subject.id, story.id);
    const one = await get(`/hexes/${story.id}/workflow`);
    assertEquals(one.body.instance.current.key, "building");
    assertEquals((await get(`/hexes/${f.projectId}/workflow`)).body, { instance: null });
    const synced = await get(`/projects/${f.projectId}/workflows/sync`, "POST");
    assertEquals([synced.status, synced.body.warnings], [200, []]);
  } finally {
    await f.cleanup();
  }
});
