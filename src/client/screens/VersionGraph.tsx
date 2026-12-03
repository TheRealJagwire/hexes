import { api } from "../lib/api.ts";
import { Link } from "../lib/router.tsx";
import { useResource } from "../lib/use-resource.ts";
import { GRAPH_WIDTH, type LegendEntry, legendOf, toGraphCommits } from "../lib/version-graph.ts";
import { GitGraph, laneColor } from "../components/GitGraph.tsx";
import { ErrorState, LoadingState, Page } from "../components/Layout.tsx";
import { ProjectHeader } from "./Project.tsx";

/** The project repository's git history as a graph of lanes, branches and merges. */
export function VersionGraphScreen({ id }: { id: string }) {
  const res = useResource(() => api.versionHistory(id), [id]);
  return (
    <Page header={<ProjectHeader projectId={id} />} width={1080}>
      <div class="flex flex-wrap items-baseline justify-between gap-3">
        <div class="flex flex-col gap-1">
          <h1 class="m-0 text-[28px] font-bold tracking-[-0.01em]">Version graph</h1>
          {res.status === "ready" && (
            <p class="m-0 text-sm text-muted">
              {res.data.commits.length}{" "}
              {res.data.truncated ? "most recent " : ""}commits across local branches and tags
              {res.data.mainBranch && (
                <>
                  ; <span class="font-mono">{res.data.mainBranch}</span> runs down the left
                </>
              )}
            </p>
          )}
        </div>
        <Link href={`/p/${id}`} class="btn">Back to the project</Link>
      </div>
      {res.status === "loading" && <LoadingState />}
      {res.status === "error" && <ErrorState message={res.error} />}
      {res.status === "ready" && (
        res.data.commits.length
          ? (
            <section
              aria-label="Commit history"
              class="rounded-2xl border border-line bg-panel px-2 py-3"
            >
              <Legend entries={legendOf(res.data)} main={res.data.mainBranch} />
              <GitGraph commits={toGraphCommits(res.data)} width={GRAPH_WIDTH} />
            </section>
          )
          : <p class="py-16 text-center text-muted">This repository has no commits yet.</p>
      )}
    </Page>
  );
}

/** Branches shown in full in a key entry before the rest fold into "and N more". */
const SHOWN = 2;

/** The graph's key: each lane color with the branches drawn in it. */
function Legend({ entries, main }: { entries: LegendEntry[]; main: string | null }) {
  return (
    <div class="flex flex-col gap-2 border-b border-line px-4 pb-3 pt-1">
      <h2 class="m-0 text-xs font-semibold uppercase tracking-wider text-muted">Key</h2>
      <ul class="m-0 flex list-none flex-wrap gap-x-5 gap-y-2 p-0 text-[13px]">
        {entries.map((e) => {
          const color = laneColor(e.lane);
          const rest = e.branches.slice(SHOWN);
          return (
            <li key={e.lane} class="flex min-w-0 max-w-full items-center gap-2">
              <span
                aria-hidden="true"
                class="inline-block h-1 w-5 flex-none rounded-full"
                style={{ background: color.line }}
              />
              <span
                class="min-w-0 truncate font-mono text-ink-2"
                title={e.branches.slice(0, SHOWN).join("\n")}
              >
                {e.branches.slice(0, SHOWN).map((b, i) => (
                  <span key={b} class={b === main ? "font-semibold text-ink" : ""}>
                    {i > 0 && ", "}
                    {b}
                  </span>
                ))}
                {!e.branches.length && <span class="text-muted">unnamed branches</span>}
              </span>
              {rest.length > 0 && (
                <span class="flex-none text-muted" title={rest.join("\n")}>
                  {`and ${rest.length} more`}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {entries.length > 1 && (
        <p class="m-0 text-xs text-muted">
          A color can stand for several branches: once a branch merges, its column goes to the next
          one.
        </p>
      )}
    </div>
  );
}
