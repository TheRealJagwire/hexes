import { assert, assertEquals, assertRejects } from "@std/assert";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildServer } from "../src/mcp/build.ts";
import { ActivityLog } from "../src/server/core/activity.ts";
import { DomainError } from "../src/server/core/errors.ts";
import { HexService } from "../src/server/core/service.ts";
import { agentExpired, agentPhase, endedAt } from "../src/shared/agents.ts";
import {
  AGENT_GONE_AFTER_MS,
  AGENT_KEEP_ENDED_MS,
  AGENT_KIND,
  AGENT_QUIET_AFTER_MS,
} from "../src/shared/constants.ts";
import {
  agentScope,
  clip,
  DESCRIPTION_MAX,
  runningAgents,
} from "../src/client/components/Agents.tsx";
import { fixture } from "./helpers.ts";

const T0 = 1_800_000_000_000;

/** A fixture whose service reads a clock the test moves by hand. */
async function timed() {
  const f = await fixture();
  const clock = { t: T0 };
  const service = new HexService(f.workspace, () => clock.t);
  return { f, s: service, clock };
}

Deno.test("an agent is running, then quiet, then taken to have ended when it stops reporting", () => {
  const hex = { status: "running" as const, lastUpdatedAtTimeInMs: T0 };
  assertEquals(agentPhase(hex, T0 + 1000), "running");
  assertEquals(agentPhase(hex, T0 + AGENT_QUIET_AFTER_MS), "quiet");
  assertEquals(agentPhase(hex, T0 + AGENT_GONE_AFTER_MS), "ended");
  assertEquals(endedAt(hex, T0 + AGENT_GONE_AFTER_MS), T0, "it ended when it last reported");
  const said = { status: "ended" as const, lastUpdatedAtTimeInMs: T0, meta: { ended_at: "x" } };
  assertEquals(endedAt(said, T0 + 5), T0, "an unreadable ended_at falls back to the last report");
});

Deno.test("an agent instance expires a day after it ended, and only then", () => {
  const ended = {
    kind: AGENT_KIND,
    status: "ended" as const,
    lastUpdatedAtTimeInMs: T0,
    meta: { ended_at: new Date(T0).toISOString() },
  };
  assert(!agentExpired(ended, T0 + AGENT_KEEP_ENDED_MS - 1));
  assert(agentExpired(ended, T0 + AGENT_KEEP_ENDED_MS));
  const silent = { kind: AGENT_KIND, status: "running" as const, lastUpdatedAtTimeInMs: T0 };
  // Silent: it is taken to have ended at its last report, so it goes a day after that.
  assert(!agentExpired(silent, T0 + AGENT_KEEP_ENDED_MS - 1));
  assert(agentExpired(silent, T0 + AGENT_KEEP_ENDED_MS));
  assert(!agentExpired({ ...ended, kind: "core.story" }, T0 + 10 * AGENT_KEEP_ENDED_MS));
});

Deno.test("an agent reports, updates and ends its instance", async () => {
  const { f, s, clock } = await timed();
  try {
    const story = await s.createHex({
      projectId: f.projectId,
      kind: "core.story",
      title: "Agents panel",
      description: "",
      status: "blocked",
      dependsOn: [],
      requiredBy: [],
      meta: {},
    });
    await assertRejects(
      () => s.reportAgent({ projectId: f.projectId, description: "hi" }),
      DomainError,
      "model",
    );
    const agent = await s.reportAgent({
      projectId: f.projectId,
      model: "Opus-5-5",
      description: "Reading the code",
      workingOn: [story.id],
    });
    assertEquals([agent.kind, agent.status, agent.title], [
      AGENT_KIND,
      "running",
      "Opus-5-5 session",
    ]);
    assertEquals(agent.meta, { model: "Opus-5-5", working_on: story.id });

    clock.t += 20_000;
    await s.reportAgent({
      projectId: f.projectId,
      agentId: agent.id,
      description: "Writing tests",
    });
    let view = (await s.agentInstances(f.projectId)).agents;
    assertEquals(view.length, 1);
    assertEquals(view[0]!.description, "Writing tests");
    assertEquals(view[0]!.model, "Opus-5-5", "a report without model keeps it");
    assertEquals(view[0]!.workingOn.map((h) => h.id), [story.id], "and keeps working_on");
    assertEquals([view[0]!.reportedAt, view[0]!.endedAt], [T0 + 20_000, null]);
    // A hex screen's scope finds the same project.
    assertEquals((await s.agentInstances(story.id)).agents.map((a) => a.id), [agent.id]);

    clock.t += 1000;
    await s.reportAgent({
      projectId: f.projectId,
      agentId: agent.id,
      description: "Done",
      workingOn: [],
      ended: true,
    });
    view = (await s.agentInstances()).agents;
    assertEquals([view[0]!.status, view[0]!.endedAt, view[0]!.workingOn], ["ended", clock.t, []]);

    // A day later it is deleted, and so is a link someone made to it.
    await s.addDependency(story.id, agent.id);
    clock.t += AGENT_KEEP_ENDED_MS;
    assertEquals((await s.agentInstances(f.projectId)).agents, []);
    await assertRejects(() => s.getHex(agent.id), DomainError);
    assertEquals((await s.getHex(story.id)).dependsOn, undefined);
    await assertRejects(
      () => s.reportAgent({ projectId: f.projectId, agentId: agent.id, description: "back" }),
      DomainError,
      "without agent_id",
    );
  } finally {
    await f.cleanup();
  }
});

Deno.test("agent instances are made only by reporting, and stay off the hex map", async () => {
  const { f, s } = await timed();
  try {
    await assertRejects(
      () =>
        s.createHex({
          projectId: f.projectId,
          kind: AGENT_KIND,
          title: "x",
          description: "",
          status: "running",
          dependsOn: [],
          requiredBy: [],
          meta: {},
        }),
      DomainError,
      "report_agent_status",
    );
    await assertRejects(
      () =>
        s.reportAgent({
          projectId: f.projectId,
          model: "m",
          description: "",
          workingOn: ["hx-hexes-fff"],
        }),
      DomainError,
    );
    const agent = await s.reportAgent({ projectId: f.projectId, model: "m", description: "" });
    await assertRejects(
      () =>
        s.reportAgent({
          projectId: f.projectId,
          model: "m",
          description: "",
          workingOn: [agent.id],
        }),
      DomainError,
      "not work",
    );
    const graph = await s.projectGraph(f.projectId);
    assert(!graph.nodes.some((n) => n.id === agent.id));
  } finally {
    await f.cleanup();
  }
});

Deno.test("report_agent_status over MCP points activity at the work, not the agent hex", async () => {
  const { f } = await timed();
  const activity = new ActivityLog();
  const [clientT, serverT] = InMemoryTransport.createLinkedPair();
  await buildServer(f.service, activity).connect(serverT);
  const client = new Client({ name: "test", version: "0" });
  await client.connect(clientT);
  const call = async (args: Record<string, unknown>) => {
    const res = await client.callTool({ name: "report_agent_status", arguments: args });
    const text = (res.content as { text: string }[])[0]!.text;
    return res.isError ? text : JSON.parse(text);
  };
  try {
    const first = await call({
      project_id: f.projectId,
      model: "GPT-6.2-Astra",
      description: "Hi",
    });
    assertEquals(first.status, "running");
    assertEquals(first.next_report_within_seconds, 20);
    assertEquals(activity.forProject(f.projectId).working, null, "no work named, no hex");

    await call({
      project_id: f.projectId,
      agent_id: first.agent_id,
      description: "On the project",
      working_on: [f.projectId],
    });
    assertEquals(activity.forProject(f.projectId).working?.hexId, f.projectId);

    const last = await call({
      project_id: f.projectId,
      agent_id: first.agent_id,
      description: "Bye",
      ended: true,
    });
    assertEquals(last, { agent_id: first.agent_id, status: "ended" });
  } finally {
    await client.close();
    await f.cleanup();
  }
});

Deno.test("the agents panel is scoped to the project a screen is about", () => {
  assertEquals(agentScope("/projects"), null);
  assertEquals(agentScope("/seeds"), null);
  assertEquals(agentScope("/"), null);
  assertEquals(agentScope("/p/hx-a-123"), "hx-a-123");
  assertEquals(agentScope("/p/hx-a-123/versions"), "hx-a-123");
  assertEquals(agentScope("/h/hx-a-456/diff/hx-a-789"), "hx-a-456");
});

Deno.test("a long agent description is cut at a word to fit one line", () => {
  assertEquals(clip("Short and sweet", DESCRIPTION_MAX), "Short and sweet");
  assertEquals(clip("Two\nlines  here", 100), "Two lines here");
  const long =
    "Reading src/shared/search.ts to see how matches are ranked by id, title prefix and recency.";
  const cut = clip(long, 40);
  assert(cut.length <= 40 && cut.endsWith("…"), cut);
  assertEquals(cut, "Reading src/shared/search.ts to see how…");
  assertEquals(clip("x".repeat(50), 10), "xxxxxxxxx…", "no space to cut at: cut mid-word");
});

Deno.test("the panel lists running and quiet agents, never ended or long-silent ones", () => {
  const view = (id: string, status: "running" | "ended", reportedAt: number) => ({
    id,
    projectId: "hx-a-111",
    projectTitle: "A",
    title: id,
    model: "m",
    description: "",
    workingOn: [],
    status,
    startedAt: T0,
    reportedAt,
    endedAt: status === "ended" ? reportedAt : null,
  });
  const now = T0 + AGENT_GONE_AFTER_MS;
  const agents = [
    view("reporting", "running", now - 5_000),
    view("quiet", "running", now - AGENT_QUIET_AFTER_MS),
    view("said-ended", "ended", now - 5_000),
    view("silent", "running", T0),
  ];
  assertEquals(runningAgents(agents, now).map((a) => a.id), ["reporting", "quiet"]);
});
