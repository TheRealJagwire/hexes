import { api } from "../lib/api.ts";
import { Link } from "../lib/router.tsx";
import { useResource } from "../lib/use-resource.ts";
import { GRAPH_WIDTH, toGraphCommits } from "../lib/version-graph.ts";
import { GitGraph } from "../components/GitGraph.tsx";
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
              <GitGraph commits={toGraphCommits(res.data)} width={GRAPH_WIDTH} />
            </section>
          )
          : <p class="py-16 text-center text-muted">This repository has no commits yet.</p>
      )}
    </Page>
  );
}
