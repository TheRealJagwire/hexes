import type { ComponentChildren, CSSProperties } from "preact";
import { useEffect, useState } from "preact/hooks";
import type {
  WorkflowInstanceView,
  WorkflowItemInstanceView,
  WorkflowStepView,
  WorkflowView,
} from "../../shared/views.ts";
import { api } from "../lib/api.ts";
import { notify, notifyError, toasts } from "../lib/toasts.ts";
import { Link } from "../lib/router.tsx";
import { useResource } from "../lib/use-resource.ts";
import {
  duration,
  instancesByStep,
  liveSteps,
  narrateWorkflow,
  pace,
  paceFill,
  storyText,
  type StoryTone,
} from "../lib/workflow.ts";
import { StatusPill } from "../components/Bits.tsx";
import { Copy } from "../components/Icons.tsx";
import { ErrorState, LoadingState } from "../components/Layout.tsx";
import { ProjectHeader } from "./Project.tsx";

/** How often running passes' elapsed time moves on between live updates. */
const TICK_MS = 5000;
/** Hexes listed on a step card before the rest fold into "and N more". */
const SHOWN = 4;

const TONE: Record<StoryTone, string> = {
  start: "var(--success)",
  wait: "var(--ready)",
  work: "var(--accent)",
  end: "var(--muted)",
};
const toneOf = (s: Pick<WorkflowStepView, "waiting">): StoryTone => s.waiting ? "wait" : "work";
const tc = (tone: StoryTone) => ({ "--tc": TONE[tone] }) as CSSProperties;

type Selection = { kind: "step" | "instance"; id: string } | null;

/** Wall-clock time, moving every `TICK_MS`. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/**
 * A running pass with its elapsed time carried on from when the server measured it, so bars
 * move between live updates. Finished passes are left as they are.
 */
function live(
  pass: WorkflowItemInstanceView,
  measuredAt: number,
  now: number,
): WorkflowItemInstanceView {
  if (pass.status !== "running") return pass;
  const elapsedMs = pass.elapsedMs + Math.max(0, now - measuredAt);
  const ratio = pass.averageMs ? Math.round((elapsedMs / pass.averageMs) * 100) / 100 : null;
  return { ...pass, elapsedMs, ratio };
}

function liveInstance(i: WorkflowInstanceView, measuredAt: number, now: number) {
  return {
    ...i,
    current: i.current && live(i.current, measuredAt, now),
    history: i.history.map((h) => live(h, measuredAt, now)),
  };
}

/**
 * `/p/:id/workflows`: each workflow drawn as a row of step cards joined by wires, with the open
 * hexes sitting in each step and how their time there compares with the step's average.
 */
export function WorkflowsScreen({ id }: { id: string }) {
  const workflows = useResource(() => api.workflows(id), [id]);
  const board = useResource(() => api.workflowInstances(id), [id]);
  const now = useNow();
  const [slug, setSlug] = useState<string | null>(null);
  const [selection, setSelection] = useState<Selection>(null);
  const [tab, setTab] = useState<"inspect" | "story">("inspect");
  const [syncing, setSyncing] = useState(false);

  useEffect(() => {
    setSlug(null);
    setSelection(null);
  }, [id]);

  const sync = async () => {
    setSyncing(true);
    try {
      const res = await api.syncWorkflows(id);
      if (res.warnings.length) {
        toasts.show(`Some workflow files were not used: ${res.warnings.join("; ")}`, "failure");
      } else notify("Workflow definitions reloaded");
      workflows.status === "ready" && workflows.reload();
      board.status === "ready" && board.reload();
    } catch (e) {
      notifyError(e);
    } finally {
      setSyncing(false);
    }
  };

  const header = <ProjectHeader projectId={id} />;
  if (workflows.status !== "ready" || board.status !== "ready") {
    const error = workflows.status === "error"
      ? workflows.error
      : board.status === "error"
      ? board.error
      : null;
    return (
      <Shell header={header}>
        {error ? <ErrorState message={error} /> : <LoadingState />}
      </Shell>
    );
  }

  const list = workflows.data;
  const instances = board.data.instances.map((i) => liveInstance(i, board.data.now, now));
  const busiest = [...list].sort((a, b) => b.running - a.running)[0];
  const wf = list.find((w) => w.slug === slug) ?? busiest;

  return (
    <Shell header={header}>
      <div class="flex flex-wrap items-end justify-between gap-4">
        <div class="flex flex-col gap-1">
          <h1 class="m-0 text-[28px] font-bold tracking-[-0.01em]">Workflows</h1>
          <p class="m-0 text-sm text-muted">
            Where open hexes are in their workflow, and how long each has been there against the
            step's usual time in this project.
          </p>
        </div>
        <div class="flex items-center gap-2.5">
          <Link href={`/p/${id}`} class="btn">Back to the project</Link>
          <button
            type="button"
            class="btn"
            onClick={sync}
            disabled={syncing}
            title="Read the built-in workflows and the repository's .hx/workflows files again"
          >
            {syncing ? "Reloading…" : "Reload definitions"}
          </button>
        </div>
      </div>

      {!wf
        ? (
          <p class="py-16 text-center text-muted">
            No workflows yet. They load the first time anything in the project changes, or with
            Reload definitions.
          </p>
        )
        : (
          <>
            <WorkflowTabs
              workflows={list}
              current={wf}
              onSelect={(w) => {
                setSlug(w.slug);
                setSelection(null);
              }}
            />
            {/* The panel sits beside the canvas only where a whole workflow still fits. */}
            <div class="grid items-start gap-6 min-[1700px]:grid-cols-[minmax(0,1fr)_340px]">
              <Canvas
                wf={wf}
                byStep={instancesByStep(wf, instances)}
                selection={selection}
                onSelect={setSelection}
              />
              <SidePanel
                wf={wf}
                instances={instances.filter((i) => i.workflowId === wf.id)}
                selection={selection}
                onSelect={setSelection}
                tab={tab}
                onTab={setTab}
              />
            </div>
          </>
        )}
    </Shell>
  );
}

function Shell({ header, children }: { header: ComponentChildren; children: ComponentChildren }) {
  return (
    <div class="flex min-h-screen flex-col bg-bg text-ink">
      {header}
      <main class="box-border flex w-full flex-1 flex-col gap-6 px-8 pb-16 pt-8">{children}</main>
    </div>
  );
}

/** One tab per workflow, with how many hexes are in it now. */
function WorkflowTabs(
  { workflows, current, onSelect }: {
    workflows: WorkflowView[];
    current: WorkflowView;
    onSelect: (w: WorkflowView) => void;
  },
) {
  return (
    <div role="tablist" aria-label="Workflows" class="flex flex-wrap gap-2">
      {workflows.map((w) => {
        const on = w.id === current.id;
        return (
          <button
            key={w.id}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => onSelect(w)}
            class={`inline-flex h-9 items-center gap-2 rounded-lg border px-3.5 text-sm font-medium ${
              on
                ? "border-ink bg-ink text-bg"
                : "border-line-strong bg-transparent text-ink-2 hover:border-line-hover"
            }`}
          >
            {w.title}
            <span
              class={`rounded px-1.5 font-mono text-xs leading-5 ${
                on ? "bg-bg/20" : "bg-panel2 text-muted"
              }`}
            >
              {w.running}
            </span>
          </button>
        );
      })}
    </div>
  );
}

// ── the canvas ───────────────────────────────────────────────────────────────

function Canvas(
  { wf, byStep, selection, onSelect }: {
    wf: WorkflowView;
    byStep: Map<string, WorkflowInstanceView[]>;
    selection: Selection;
    onSelect: (s: Selection) => void;
  },
) {
  const steps = liveSteps(wf);
  return (
    <section
      aria-label={`${wf.title} workflow`}
      class="wf-canvas min-w-0 overflow-x-auto rounded-2xl border border-line"
    >
      <ol class="m-0 flex w-max list-none items-start p-7">
        <li class="flex items-start">
          <EndCard tone="start" lead="When" title="Opened" note={kindsNote(wf)} />
        </li>
        {steps.map((s) => {
          const here = byStep.get(s.id) ?? [];
          return (
            <li key={s.id} class="flex items-start">
              <Wire tone={toneOf(s)} flowing={here.length > 0} />
              <StepCard
                step={s}
                here={here}
                selected={selection?.kind === "step" && selection.id === s.id}
                selectedInstance={selection?.kind === "instance" ? selection.id : null}
                onSelect={onSelect}
              />
            </li>
          );
        })}
        <li class="flex items-start">
          <Wire tone="end" flowing={false} />
          <EndCard tone="end" lead="Then" title="Finished" note="Done, merged or closed" />
        </li>
      </ol>
    </section>
  );
}

function kindsNote(wf: WorkflowView): string {
  return wf.kinds.length ? wf.kinds.map((k) => k.replace(/^core\./, "")).join(", ") : "No kinds";
}

/** The vertical place of every port: the middle of a card's header row. */
const PORT_Y = 22;
/** The length of a wire between two cards. */
const WIRE = 40;

/** A link between two cards, with dots moving along it while hexes sit in the step it leads to. */
function Wire({ tone, flowing }: { tone: StoryTone; flowing: boolean }) {
  return (
    <svg
      width={WIRE}
      height={PORT_Y * 2}
      class="flex-none overflow-visible"
      style={tc(tone)}
      aria-hidden="true"
    >
      <path
        d={`M0 ${PORT_Y}H${WIRE}`}
        style={{ stroke: "var(--tc)", strokeWidth: 1.75, opacity: 0.8 }}
      />
      {flowing && (
        <path
          d={`M0 ${PORT_Y}H${WIRE}`}
          class="wf-flow"
          style={{ stroke: "var(--ink)", strokeWidth: 3, strokeDasharray: "1 12" }}
        />
      )}
    </svg>
  );
}

function Port({ side }: { side: "in" | "out" }) {
  return (
    <i
      aria-hidden="true"
      class={`absolute size-[11px] rounded-full border-[1.75px] border-(--tc) bg-(--tc) ${
        side === "in" ? "-left-1.5" : "-right-1.5"
      }`}
      style={{ top: `${PORT_Y - 5.5}px` }}
    />
  );
}

/** The start and finish of a workflow: no timing, just where hexes come from and go. */
function EndCard(
  { tone, lead, title, note }: { tone: StoryTone; lead: string; title: string; note: string },
) {
  return (
    <div
      class="relative w-[136px] flex-none rounded-md border border-line-strong bg-panel"
      style={tc(tone)}
    >
      <span class="absolute -bottom-px -left-px -top-px w-1 rounded-l-md bg-(--tc)" />
      {tone === "start" ? <Port side="out" /> : <Port side="in" />}
      <div class="flex h-11 items-center gap-2 pl-4 pr-3">
        <Badge tone={tone} />
        <span class="font-mono text-[11px] font-semibold tracking-[.04em] text-(--tc)">{lead}</span>
      </div>
      <div class="px-4 pb-3">
        <div class="text-sm font-semibold">{title}</div>
        <div class="mt-0.5 text-xs text-muted">{note}</div>
      </div>
    </div>
  );
}

const GLYPH: Record<StoryTone, ComponentChildren> = {
  start: <path d="M9 1.5 3.5 9H8l-1 5.5L12.5 7H8z" />,
  wait: (
    <>
      <circle cx="8" cy="8" r="6" />
      <path d="M8 4.8V8l2.3 1.5" />
    </>
  ),
  work: <path d="M5 3.2v9.6L12.6 8z" />,
  end: <path d="M3 8.5 6.5 12 13 4.5" />,
};

/** A colored square with the tone's glyph: a bolt, a clock, a play mark or a check. */
function Badge({ tone, size = 20 }: { tone: StoryTone; size?: number }) {
  return (
    <span
      class="grid flex-none place-items-center rounded bg-(--tc) text-panel"
      style={{ ...tc(tone), width: `${size}px`, height: `${size}px` }}
    >
      <svg
        viewBox="0 0 16 16"
        width={size * 0.6}
        height={size * 0.6}
        style={{
          fill: "none",
          stroke: "currentColor",
          strokeWidth: 1.75,
          strokeLinecap: "round",
          strokeLinejoin: "round",
        }}
        aria-hidden="true"
      >
        {GLYPH[tone]}
      </svg>
    </span>
  );
}

function StepCard(
  { step, here, selected, selectedInstance, onSelect }: {
    step: WorkflowStepView;
    here: WorkflowInstanceView[];
    selected: boolean;
    selectedInstance: string | null;
    onSelect: (s: Selection) => void;
  },
) {
  const tone = toneOf(step);
  const over = here.filter((i) => (i.current?.ratio ?? 0) > 1).length;
  return (
    <div
      class={`relative w-[232px] flex-none rounded-md border bg-panel transition-[box-shadow,border-color] ${
        selected
          ? "border-(--tc) shadow-[0_0_0_1px_var(--tc)]"
          : "border-line-strong hover:border-line-hover"
      }`}
      style={tc(tone)}
    >
      <span class="absolute -bottom-px -left-px -top-px w-1 rounded-l-md bg-(--tc)" />
      <Port side="in" />
      <Port side="out" />
      <button
        type="button"
        onClick={() => onSelect(selected ? null : { kind: "step", id: step.id })}
        aria-pressed={selected}
        class="block w-full border-0 bg-transparent p-0 text-left text-ink"
      >
        <div class="flex h-11 items-center gap-2 pl-4 pr-3">
          <Badge tone={tone} />
          <span class="font-mono text-[11px] font-semibold tracking-[.04em] text-(--tc)">
            {step.waiting ? "Wait" : "Work"}
          </span>
          <span
            class="ml-auto rounded bg-panel2 px-1.5 py-[3px] font-mono text-[11px] leading-none text-ink-2"
            title={step.samples
              ? `Average over ${step.samples} finished ${step.samples === 1 ? "pass" : "passes"}`
              : "No hex has finished this step yet"}
          >
            {step.averageMs === null ? "no avg" : `avg ${duration(step.averageMs)}`}
          </span>
        </div>
        <div class="px-4 text-sm font-semibold leading-snug">{step.title}</div>
        {step.description && (
          <div class="px-4 pt-0.5 text-xs leading-normal text-muted">{step.description}</div>
        )}
      </button>
      <div class="mx-4 mt-2.5 flex flex-wrap gap-1 border-t border-dashed border-line pt-2.5">
        {step.statuses.map((s) => <StatusPill key={s} status={s} />)}
      </div>
      <div class="mt-2.5 border-t border-dashed border-line px-2 pb-2 pt-1.5">
        <div class="flex items-baseline justify-between px-2 pb-1 font-mono text-[11px] text-muted">
          <span>{here.length ? `${here.length} here now` : "Nothing here now"}</span>
          {over > 0 && <span class="text-blocked">{over} over avg</span>}
        </div>
        {here.slice(0, SHOWN).map((i) => (
          <PassRow
            key={i.id}
            inst={i}
            selected={selectedInstance === i.id}
            onSelect={() =>
              onSelect(selectedInstance === i.id ? null : { kind: "instance", id: i.id })}
          />
        ))}
        {here.length > SHOWN && (
          <button
            type="button"
            onClick={() => onSelect({ kind: "step", id: step.id })}
            class="w-full rounded border-0 bg-transparent px-2 py-1 text-left text-xs text-muted hover:text-ink"
          >
            and {here.length - SHOWN} more
          </button>
        )}
      </div>
    </div>
  );
}

/** A hex in a step: its title, time there, and a bar filling toward the step's average. */
function PassRow(
  { inst, selected, onSelect }: {
    inst: WorkflowInstanceView;
    selected: boolean;
    onSelect: () => void;
  },
) {
  const pass = inst.current!;
  const p = pace(pass.ratio);
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      title={`${inst.subject.id} · ${duration(pass.elapsedMs)} here · ${p.label}`}
      class={`flex w-full flex-col gap-1 rounded border-0 px-2 py-1.5 text-left text-ink ${
        selected ? "bg-panel2" : "bg-transparent hover:bg-panel2"
      }`}
    >
      <span class="flex w-full items-baseline gap-2 text-[13px]">
        <span class="min-w-0 flex-1 truncate">{inst.subject.title}</span>
        <span
          class={`flex-none font-mono text-[11px] ${
            p.tone === "over" ? "text-blocked" : "text-muted"
          }`}
        >
          {duration(pass.elapsedMs)}
        </span>
      </span>
      <PaceBar ratio={pass.ratio} />
    </button>
  );
}

/** Elapsed time against the average: fills to the average, and turns red past it. */
function PaceBar({ ratio, tall = false }: { ratio: number | null; tall?: boolean }) {
  const p = pace(ratio);
  return (
    <span
      class={`relative block w-full overflow-hidden rounded-full bg-line-soft ${
        tall ? "h-1.5" : "h-1"
      }`}
      aria-hidden="true"
    >
      {p.tone !== "none" && (
        <span
          class={`absolute inset-y-0 left-0 rounded-full ${
            p.tone === "over" ? "bg-blocked" : "bg-(--tc)"
          }`}
          style={{ width: `${paceFill(ratio) * 100}%` }}
        />
      )}
    </span>
  );
}

// ── the side panel ───────────────────────────────────────────────────────────

function SidePanel(
  { wf, instances, selection, onSelect, tab, onTab }: {
    wf: WorkflowView;
    instances: WorkflowInstanceView[];
    selection: Selection;
    onSelect: (s: Selection) => void;
    tab: "inspect" | "story";
    onTab: (t: "inspect" | "story") => void;
  },
) {
  const step = selection?.kind === "step" ? wf.steps.find((s) => s.id === selection.id) : undefined;
  const inst = selection?.kind === "instance"
    ? instances.find((i) => i.id === selection.id)
    : undefined;
  return (
    <aside class="card flex w-full min-w-0 max-w-[760px] flex-col overflow-hidden min-[1700px]:max-w-none">
      <div role="tablist" class="flex border-b border-line px-2">
        {(["inspect", "story"] as const).map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            onClick={() => onTab(t)}
            class={`-mb-px h-11 border-0 border-b-2 bg-transparent px-3 text-sm font-semibold capitalize ${
              tab === t ? "border-ink text-ink" : "border-transparent text-muted hover:text-ink"
            }`}
          >
            {t}
          </button>
        ))}
      </div>
      <div class="flex flex-col gap-5 p-5">
        {tab === "story"
          ? <Story wf={wf} />
          : inst
          ? <InstanceDetail inst={inst} onSelect={onSelect} />
          : step
          ? (
            <StepDetail
              step={step}
              here={instances.filter((i) => i.current?.itemId === step.id)}
              onSelect={onSelect}
            />
          )
          : <Overview wf={wf} instances={instances} />}
      </div>
    </aside>
  );
}

const LABEL = "m-0 font-mono text-[11px] font-semibold uppercase tracking-[.04em] text-muted";

function Stats({ items }: { items: [string, string][] }) {
  return (
    <dl class="m-0 grid grid-cols-3 rounded-md border border-line">
      {items.map(([value, label]) => (
        <div
          key={label}
          class="px-3 py-2.5 [&:not(:first-child)]:border-l [&:not(:first-child)]:border-line"
        >
          <dd class="m-0 font-mono text-lg font-semibold leading-tight">{value}</dd>
          <dt class="text-[11px] text-muted">{label}</dt>
        </div>
      ))}
    </dl>
  );
}

function Overview({ wf, instances }: { wf: WorkflowView; instances: WorkflowInstanceView[] }) {
  const running = instances.filter((i) => i.status === "running");
  const over = running.filter((i) => (i.current?.ratio ?? 0) > 1).length;
  const passes = wf.steps.reduce((n, s) => n + s.samples, 0);
  return (
    <>
      <div>
        <h2 class="m-0 text-[15px] font-bold">{wf.title}</h2>
        {wf.description && (
          <p class="m-0 mt-1 text-sm leading-normal text-muted">{wf.description}</p>
        )}
      </div>
      <Stats
        items={[[String(running.length), "open hexes"], [String(over), "over average"], [
          String(passes),
          "passes timed",
        ]]}
      />
      <p class="m-0 text-sm leading-normal text-muted">
        Select a step or a hex on the canvas to see its times. A bar fills toward the step's average
        and turns red past it.
      </p>
      <div class="flex flex-col gap-2">
        <h3 class={LABEL}>Legend</h3>
        {(["wait", "work"] as const).map((t) => (
          <div key={t} class="flex items-center gap-2.5 text-sm text-ink-2" style={tc(t)}>
            <Badge tone={t} size={18} />
            <b class="w-10 font-mono text-[11px] text-(--tc)">{t === "wait" ? "Wait" : "Work"}</b>
            {t === "wait" ? "Time spent waiting on something" : "Time spent being worked on"}
          </div>
        ))}
      </div>
      <p class="m-0 border-t border-line pt-4 text-xs leading-normal text-muted">
        {wf.source === "builtin"
          ? (
            <>
              Built in. Override it with <code class="font-mono">.hx/workflows/{wf.slug}.json</code>
              {" "}
              in the repository, then reload definitions.
            </>
          )
          : (
            <>
              Defined in{" "}
              <code class="font-mono">{wf.source}</code>. Edit it, then reload definitions.
            </>
          )}
      </p>
    </>
  );
}

function StepDetail(
  { step, here, onSelect }: {
    step: WorkflowStepView;
    here: WorkflowInstanceView[];
    onSelect: (s: Selection) => void;
  },
) {
  const tone = toneOf(step);
  return (
    <>
      <div class="flex items-center gap-3" style={tc(tone)}>
        <Badge tone={tone} size={34} />
        <div>
          <h2 class="m-0 text-[15px] font-bold">{step.title}</h2>
          <p class="m-0 mt-0.5 text-xs text-muted">
            {step.waiting ? "Waiting" : "Being worked"} while{" "}
            {step.statuses.map((s) => s.replaceAll("_", " ")).join(" or ")}
          </p>
        </div>
      </div>
      {step.description && <p class="m-0 text-sm leading-normal text-ink-2">{step.description}</p>}
      <Stats
        items={[
          [String(here.length), "here now"],
          [step.averageMs === null ? "—" : duration(step.averageMs), "usually"],
          [String(step.samples), "passes timed"],
        ]}
      />
      <div class="flex flex-col gap-1" style={tc(tone)}>
        <h3 class={`${LABEL} pb-1`}>Here now</h3>
        {here.length
          ? here.map((i) => (
            <PassRow
              key={i.id}
              inst={i}
              selected={false}
              onSelect={() => onSelect({ kind: "instance", id: i.id })}
            />
          ))
          : <p class="m-0 text-sm text-muted">No open hex is in this step.</p>}
      </div>
    </>
  );
}

function InstanceDetail(
  { inst, onSelect }: { inst: WorkflowInstanceView; onSelect: (s: Selection) => void },
) {
  const cur = inst.current;
  const p = pace(cur?.ratio ?? null);
  return (
    <>
      <div class="flex flex-col gap-1.5">
        <div class="flex items-center gap-2">
          <Link href={`/h/${inst.subject.id}`} class="font-mono text-xs text-ink-2">
            {inst.subject.id}
          </Link>
          <StatusPill status={inst.subject.status} />
        </div>
        <h2 class="m-0 text-[15px] font-bold leading-snug">
          <Link href={`/h/${inst.subject.id}`} class="text-ink no-underline hover:underline">
            {inst.subject.title}
          </Link>
        </h2>
      </div>
      {cur && (
        <div
          class="flex flex-col gap-2 rounded-md border border-line p-3.5"
          style={tc(cur.waiting ? "wait" : "work")}
        >
          <div class="flex items-baseline justify-between gap-2">
            <button
              type="button"
              onClick={() => onSelect({ kind: "step", id: cur.itemId })}
              class="border-0 bg-transparent p-0 text-left text-sm font-semibold text-ink hover:underline"
            >
              {cur.title}
            </button>
            <span class={`font-mono text-xs ${p.tone === "over" ? "text-blocked" : "text-muted"}`}>
              {p.label}
            </span>
          </div>
          <PaceBar ratio={cur.ratio} tall />
          <div class="flex justify-between font-mono text-xs text-muted">
            <span>{duration(cur.elapsedMs)} here</span>
            <span>
              {cur.averageMs === null ? "no average" : `usually ${duration(cur.averageMs)}`}
            </span>
          </div>
        </div>
      )}
      <div class="flex flex-col gap-2">
        <h3 class={LABEL}>History</h3>
        <ol class="m-0 flex list-none flex-col p-0">
          {[...inst.history].reverse().map((h) => (
            <li
              key={h.id}
              class="group relative flex gap-3 pb-3 pl-4 last:pb-0"
              style={tc(h.waiting ? "wait" : "work")}
            >
              <span class="absolute left-0 top-1.5 size-2 rounded-full bg-(--tc)" />
              <span class="absolute bottom-0 left-[3.5px] top-4 w-px bg-line group-last:hidden" />
              <span class="flex min-w-0 flex-1 flex-col">
                <span class="text-sm">{h.title}</span>
                <span class="font-mono text-[11px] text-muted">
                  {new Date(h.startedAt).toLocaleString()}
                </span>
              </span>
              <span class="flex flex-none flex-col items-end font-mono text-[11px]">
                <span class={pace(h.ratio).tone === "over" ? "text-blocked" : "text-ink-2"}>
                  {duration(h.elapsedMs)}
                </span>
                <span class="text-muted">
                  {h.status === "running" ? "now" : pace(h.ratio).label}
                </span>
              </span>
            </li>
          ))}
        </ol>
      </div>
    </>
  );
}

/** The workflow in plain words, with a button to copy it. */
function Story({ wf }: { wf: WorkflowView }) {
  const copy = () =>
    navigator.clipboard.writeText(storyText(wf)).then(
      () => notify("Workflow copied"),
      (e) => notifyError(e),
    );
  return (
    <>
      <div class="flex items-center justify-between gap-3 text-xs text-muted">
        <span>{wf.title}, in plain words</span>
        <button type="button" class="btn h-8 px-2.5 text-[13px]" onClick={copy}>
          <Copy size={14} /> Copy
        </button>
      </div>
      <div class="flex flex-col gap-1 rounded-md border border-line bg-panel2 px-3.5 py-3 text-[13px] leading-normal">
        {narrateWorkflow(wf).map((l, i) => (
          <div
            key={i}
            class="flex gap-2"
            style={{ ...tc(l.tone), paddingLeft: i === 0 ? 0 : "16px" }}
          >
            <span class="w-10 flex-none font-mono text-[11.5px] font-semibold text-(--tc)">
              {l.lead}
            </span>
            <span class="min-w-0">
              {l.text}
              {l.aside && <span class="block text-xs text-muted">{l.aside}</span>}
            </span>
          </div>
        ))}
      </div>
    </>
  );
}

// ── a hex's own place in its workflow ────────────────────────────────────────

/**
 * For the hex screen: the steps of the hex's workflow top to bottom, the one it is in now marked
 * with its time there against the usual. Nothing when no workflow tracks the hex.
 */
export function HexWorkflowPanel({ hexId, projectId }: { hexId: string; projectId: string }) {
  // The server measured elapsed time when it answered: keep when that was, to carry it on.
  const status = useResource(
    async () => ({ ...(await api.hexWorkflow(hexId)), at: Date.now() }),
    [hexId],
  );
  const workflows = useResource(() => api.workflows(projectId, true), [projectId]);
  const now = useNow();
  if (status.status !== "ready" || workflows.status !== "ready") return null;
  const measured = status.data.instance;
  if (!measured) return null;
  const inst = liveInstance(measured, status.data.at, now);
  const wf = workflows.data.find((w) => w.id === inst.workflowId);
  if (!wf) return null;
  const lastPass = (stepId: string) => [...inst.history].reverse().find((h) => h.itemId === stepId);
  const cur = inst.current;
  return (
    <section aria-labelledby="workflow-h" class="card flex flex-col gap-3 p-[22px]">
      <div class="flex items-baseline justify-between gap-3">
        <h2 id="workflow-h" class="m-0 text-[15px] font-semibold tracking-[0.02em] text-muted">
          Workflow: {wf.title}
        </h2>
        <Link href={`/p/${projectId}/workflows`} class="text-[13px] text-accent">
          See all
        </Link>
      </div>
      {inst.status === "ended" && (
        <p class="m-0 text-sm text-muted">
          Finished {inst.endedAt ? new Date(inst.endedAt).toLocaleDateString() : ""}.
        </p>
      )}
      <ol class="m-0 flex list-none flex-col p-0">
        {liveSteps(wf).map((s) => {
          const here = cur?.itemId === s.id ? cur : null;
          const past = here ? null : lastPass(s.id);
          const tone = toneOf(s);
          return (
            <li key={s.id} class="group relative flex gap-3 pb-3 pl-5 last:pb-0" style={tc(tone)}>
              <span
                class={`absolute left-0 top-1 size-2.5 rounded-full border-[1.75px] border-(--tc) ${
                  here || past ? "bg-(--tc)" : "bg-panel"
                } ${here ? "shadow-[0_0_0_3px_color-mix(in_srgb,var(--tc)_30%,transparent)]" : ""}`}
              />
              <span class="absolute bottom-0 left-[4.5px] top-4 w-px bg-line group-last:hidden" />
              <span class="flex min-w-0 flex-1 flex-col gap-1">
                <span class={`text-sm ${here ? "font-semibold text-ink" : "text-ink-2"}`}>
                  {s.title}
                </span>
                {here && (
                  <>
                    <PaceBar ratio={here.ratio} />
                    <span class="flex justify-between font-mono text-[11px] text-muted">
                      <span class={pace(here.ratio).tone === "over" ? "text-blocked" : ""}>
                        {duration(here.elapsedMs)} here
                      </span>
                      <span>
                        {here.averageMs === null
                          ? "no average yet"
                          : `usually ${duration(here.averageMs)}`}
                      </span>
                    </span>
                  </>
                )}
                {past && (
                  <span class="font-mono text-[11px] text-muted">
                    took {duration(past.elapsedMs)}
                  </span>
                )}
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
