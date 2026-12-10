import { signal } from "@preact/signals";
import { useEffect, useState } from "preact/hooks";
import { type AgentPhase, agentPhase } from "../../shared/agents.ts";
import { AGENT_ENDED_AT_KEY } from "../../shared/constants.ts";
import type { Hex } from "../../shared/schemas.ts";
import type { AgentInstanceView } from "../../shared/views.ts";
import { api } from "../lib/api.ts";
import { plural, relativeTime } from "../lib/format.ts";
import { Link, location } from "../lib/router.tsx";
import { useResource } from "../lib/use-resource.ts";
import { Bot, ChevronDown } from "./Icons.tsx";

const OPEN_KEY = "hexes-agents-open";
const PANEL_ID = "agents-panel";
/** How often "12s ago" and running → quiet are worked out again between live updates. */
const TICK_MS = 5000;

/** Whether the agents panel under the top bar is expanded; kept across visits. */
const agentsOpen = signal(readOpen());

function readOpen(): boolean {
  try {
    return localStorage.getItem(OPEN_KEY) === "1";
  } catch {
    return false;
  }
}

function setOpen(open: boolean): void {
  agentsOpen.value = open;
  try {
    localStorage.setItem(OPEN_KEY, open ? "1" : "0");
  } catch {
    // Private mode: the panel just won't remember.
  }
}

/**
 * The project the current screen is about, as a hex id the server can find it by: a project
 * screen's id, or the hex a hex screen shows. Null on screens about every project.
 */
export function agentScope(path: string): string | null {
  const m = /^\/[ph]\/([^/]+)/.exec(path);
  return m ? decodeURIComponent(m[1]!) : null;
}

/** The current time, moving on every `TICK_MS`. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, []);
  return now;
}

function useAgents() {
  const scope = agentScope(location.value.path);
  const agents = useResource(() => api.agentInstances(scope ?? undefined), [scope]);
  return { scope, agents };
}

const DOT: Record<AgentPhase, string> = {
  running: "bg-accent animate-pulse",
  quiet: "bg-draft",
  ended: "bg-line-strong",
};

const PHASE_LABEL: Record<AgentPhase, string> = {
  running: "Running",
  quiet: "Quiet",
  ended: "Ended",
};

/** The button in the top bar that shows how many agents are running and opens the panel. */
export function AgentsToggle() {
  const { agents } = useAgents();
  const now = useNow();
  const live = agents.status === "ready" ? runningAgents(agents.data.agents, now).length : 0;
  const open = agentsOpen.value;
  const label = live === 0 ? "No agents running" : `${plural(live, "agent")} running`;
  return (
    <button
      type="button"
      onClick={() => setOpen(!open)}
      aria-expanded={open}
      aria-controls={PANEL_ID}
      title={open ? "Hide agents" : "Show agents"}
      class="inline-flex h-11 flex-none items-center gap-1.5 rounded-[10px] border border-line-strong bg-transparent px-2.5 text-sm text-ink-2"
    >
      <span class="relative inline-flex">
        <Bot size={18} />
        {live > 0 && (
          <span class="absolute -right-1 -top-1 size-2 rounded-full bg-accent" aria-hidden="true" />
        )}
      </span>
      <span class="sr-only">{label}</span>
      <span aria-hidden="true" class="font-mono tabular-nums">{live}</span>
      <ChevronDown size={12} class={`transition-transform ${open ? "rotate-180" : ""}`} />
    </button>
  );
}

/** The expanded list of agents, inside the sticky top bar so it moves with it. */
export function AgentsPanel() {
  const { scope, agents } = useAgents();
  const now = useNow();
  if (!agentsOpen.value) return null;
  const running = agents.status === "ready" ? runningAgents(agents.data.agents, now) : [];
  return (
    <section id={PANEL_ID} aria-label="Agents" class="border-t border-line bg-panel">
      <div class="max-h-[40vh] overflow-y-auto px-8 pt-3">
        <h2 class="m-0 mb-1 text-[13px] font-semibold uppercase tracking-[0.04em] text-muted">
          Running Agents
        </h2>
        {agents.status === "loading" && <p class="m-0 text-sm text-muted">Loading…</p>}
        {agents.status === "error" && (
          <p role="alert" class="m-0 text-sm text-danger">{agents.error}</p>
        )}
        {agents.status === "ready" && (running.length === 0
          ? (
            <p class="m-0 pb-1 text-sm text-muted">
              No agents are running{scope ? " in this project" : ""}. An agent shows up here while
              it reports with <code class="font-mono">report_agent_status</code>.
            </p>
          )
          : (
            <ul class="m-0 list-none divide-y divide-line p-0">
              {running.map((a) => <AgentRow key={a.id} agent={a} now={now} showProject={!scope} />)}
            </ul>
          ))}
      </div>
      <DrawerHandle />
    </section>
  );
}

/**
 * The grip along the bottom of the open panel: clicking it folds the panel back into the top bar.
 * Focus then goes to the top bar's toggle, so keyboard users are not left on a removed element.
 */
function DrawerHandle() {
  const collapse = () => {
    setOpen(false);
    document.querySelector<HTMLElement>(`[aria-controls="${PANEL_ID}"]`)?.focus();
  };
  return (
    <button
      type="button"
      onClick={collapse}
      aria-controls={PANEL_ID}
      aria-label="Collapse the agents list"
      title="Collapse"
      class="group flex h-5 w-full cursor-pointer items-center justify-center border-0 bg-transparent p-0"
    >
      <span
        aria-hidden="true"
        class="h-1 w-10 rounded-full bg-line-strong transition-colors group-hover:bg-muted group-focus-visible:bg-accent"
      />
    </button>
  );
}

function AgentRow(
  { agent, now, showProject }: { agent: AgentInstanceView; now: number; showProject: boolean },
) {
  const phase = agentPhase(asHex(agent), now);
  const when = `${phase === "quiet" ? "quiet · " : ""}${shortAgo(agent.reportedAt, now)}`;
  return (
    <li class="flex min-w-0 items-center gap-2.5 py-1.5 text-sm">
      <span class={`size-2 flex-none rounded-full ${DOT[phase]}`} aria-hidden="true" />
      <span class="sr-only">{PHASE_LABEL[phase]}:</span>
      <span class="flex-none rounded bg-accent-bg px-1.5 font-mono text-xs leading-5 text-accent">
        {agent.model || "unknown model"}
      </span>
      <Link
        href={`/h/${agent.id}`}
        class="max-w-[16rem] flex-none truncate font-semibold text-ink no-underline"
        title={agent.title}
      >
        {agent.title}
      </Link>
      {showProject && agent.projectId && (
        <Link
          href={`/p/${agent.projectId}`}
          class="max-w-[10rem] flex-none truncate text-muted no-underline"
        >
          {agent.projectTitle}
        </Link>
      )}
      {agent.workingOn.map((h) => (
        <Link
          key={h.id}
          href={`/h/${h.id}`}
          class="flex-none font-mono text-xs text-ink-2 no-underline hover:underline"
          title={h.title}
        >
          {h.id}
        </Link>
      ))}
      <span class="min-w-0 flex-1 truncate text-ink-2" title={agent.description}>
        {clip(agent.description, DESCRIPTION_MAX)}
      </span>
      <span
        class="flex-none font-mono text-xs text-muted"
        title={`Last report ${new Date(agent.reportedAt).toLocaleString()}`}
      >
        {when}
      </span>
    </li>
  );
}

/** Descriptions are cut to this many characters, so a row fits on one line on a laptop screen. */
export const DESCRIPTION_MAX = 100;

/** `text` on one line, cut at a word to at most `max` characters, with "…" when cut. */
export function clip(text: string, max: number): string {
  const line = text.replace(/\s+/g, " ").trim();
  if (line.length <= max) return line;
  const cut = line.slice(0, max - 1);
  // A space right after the cut still ends a whole word, so look one character further for it.
  const space = line.slice(0, max).lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/**
 * The agents still running at `now`: reporting, or quiet on a long step. Ones that said they ended,
 * or have been silent past `AGENT_GONE_AFTER_MS`, are left out (the server keeps them a day).
 */
export function runningAgents(agents: readonly AgentInstanceView[], now: number) {
  return agents.filter((a) => agentPhase(asHex(a), now) !== "ended");
}

/** "8s ago" under a minute, where `relativeTime` would only say "just now". */
function shortAgo(ms: number, now: number): string {
  const secs = Math.max(0, Math.round((now - ms) / 1000));
  return secs < 60 ? `${secs}s ago` : relativeTime(ms, now);
}

/** The fields `agentPhase` reads, from a view. */
function asHex(a: AgentInstanceView): Pick<Hex, "status" | "meta" | "lastUpdatedAtTimeInMs"> {
  const hex: Pick<Hex, "status" | "meta" | "lastUpdatedAtTimeInMs"> = {
    status: a.status,
    lastUpdatedAtTimeInMs: a.reportedAt,
  };
  if (a.status === "ended" && a.endedAt !== null) {
    hex.meta = { [AGENT_ENDED_AT_KEY]: new Date(a.endedAt).toISOString() };
  }
  return hex;
}
