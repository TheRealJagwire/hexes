import { kindQualifier } from "../../shared/graph.ts";
import type { WorkflowInstanceView, WorkflowStepView, WorkflowView } from "../../shared/views.ts";

/** "45s", "12m", "2h 10m", "3d 4h": the two largest units, rounded down. */
export function duration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return m % 60 ? `${h}h ${m % 60}m` : `${h}h`;
  const d = Math.floor(h / 24);
  return h % 24 ? `${d}d ${h % 24}h` : `${d}d`;
}

export type PaceTone = "under" | "over" | "none";

/** How a pass compares with its step's average, in words and as a tone to color it by. */
export function pace(ratio: number | null): { label: string; tone: PaceTone } {
  if (ratio === null) return { label: "no average yet", tone: "none" };
  if (ratio > 1) return { label: `${ratio.toFixed(1)}× usual`, tone: "over" };
  return { label: `${Math.round(ratio * 100)}% of usual`, tone: "under" };
}

/** How far to fill a pace bar: the share of the average used, capped at the full bar. */
export function paceFill(ratio: number | null): number {
  return ratio === null ? 0 : Math.min(1, Math.max(0, ratio));
}

/** `["core.story", "core.bug"]` → "story or bug"; `[]` → "nothing". */
export function kindsPhrase(kinds: readonly string[]): string {
  const names = kinds.map(kindQualifier).map((k) => k.replaceAll("_", " "));
  if (!names.length) return "nothing";
  if (names.length === 1) return names[0]!;
  return `${names.slice(0, -1).join(", ")} or ${names.at(-1)}`;
}

/** The running instances in each step of `wf`, by step id, slowest against its average first. */
export function instancesByStep(
  wf: WorkflowView,
  instances: readonly WorkflowInstanceView[],
): Map<string, WorkflowInstanceView[]> {
  const out = new Map<string, WorkflowInstanceView[]>(wf.steps.map((s) => [s.id, []]));
  for (const i of instances) {
    if (i.workflowId !== wf.id || i.status !== "running" || !i.current) continue;
    out.get(i.current.itemId)?.push(i);
  }
  const ratio = (i: WorkflowInstanceView) => i.current?.ratio ?? -1;
  for (const list of out.values()) {
    list.sort((a, b) => ratio(b) - ratio(a) || b.current!.elapsedMs - a.current!.elapsedMs);
  }
  return out;
}

/** Live steps only: what the workflow does now. */
export function liveSteps(wf: WorkflowView): WorkflowStepView[] {
  return wf.steps.filter((s) => s.status === "available");
}

export type StoryTone = "start" | "wait" | "work" | "end";

export interface StoryLine {
  tone: StoryTone;
  lead: string;
  text: string;
  /** A muted aside: how long it usually takes, or a note. */
  aside?: string;
}

/** The workflow in plain words, one line per step, from opening to finished. */
export function narrateWorkflow(wf: WorkflowView): StoryLine[] {
  const steps = liveSteps(wf);
  const lines: StoryLine[] = [{
    tone: "start",
    lead: "When",
    text: wf.kinds.length
      ? `${/^[aeiou]/.test(kindsPhrase(wf.kinds)) ? "an" : "a"} ${kindsPhrase(wf.kinds)} is open`
      : "nothing: no kinds follow this workflow",
  }];
  for (const s of steps) {
    lines.push({
      tone: s.waiting ? "wait" : "work",
      lead: s.waiting ? "Wait" : "Work",
      text: `${s.title}, while ${s.statuses.map((x) => x.replaceAll("_", " ")).join(" or ")}`,
      aside: s.averageMs === null
        ? "no finished passes yet"
        : `usually ${duration(s.averageMs)} · ${s.samples} ${s.samples === 1 ? "pass" : "passes"}`,
    });
  }
  lines.push({ tone: "end", lead: "Then", text: "finished, once it is done, merged or closed" });
  return lines;
}

/** The workflow in plain words as text, for copying. */
export function storyText(wf: WorkflowView): string {
  return [
    wf.title,
    "",
    ...narrateWorkflow(wf).map((l) => `${l.lead} ${l.text}${l.aside ? ` (${l.aside})` : ""}`),
  ].join("\n");
}
