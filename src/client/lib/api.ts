import type {
  CreateHexRequest,
  CreateProjectRequest,
  CreateSeedRequest,
  Hex,
  UpdateHexRequest,
  UpdateSeedRequest,
} from "../../shared/schemas.ts";
import type {
  AgentActivity,
  AgentInstancesView,
  ApiError,
  BaseBranchView,
  ChannelsState,
  CreateProjectResult,
  FactsQuery,
  FactsResult,
  HexSummary,
  HexView,
  ProjectGraph,
  ProjectSummary,
  ProjectView,
  PullRequestDiff,
  RecentProject,
  SeedView,
  VersionHistory,
  WorkflowInstancesView,
  WorkflowInstanceView,
  WorkflowSyncResult,
  WorkflowView,
  WorkspaceState,
} from "../../shared/views.ts";

export class ApiFailure extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    ...(body === undefined
      ? {}
      : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  });
  const json: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const message = (json as ApiError | null)?.error ?? `Request failed (${res.status})`;
    throw new ApiFailure(message, res.status);
  }
  return json as T;
}

type CreateHexInput =
  & Omit<CreateHexRequest, "description" | "status" | "requiredBy" | "dependsOn" | "meta">
  & {
    description: string;
    status: CreateHexRequest["status"];
    requiredBy: string[];
    dependsOn: string[];
    meta: Record<string, string>;
  };

export const api = {
  state: () => request<WorkspaceState>("GET", "/state"),
  /** The `hexes-channel` processes listening on the open workspace. */
  channels: () => request<ChannelsState>("GET", "/channels"),
  /** Agent instances in the project `scope` (any hex id in it) belongs to, or in every project. */
  agentInstances: (scope?: string) =>
    request<AgentInstancesView>(
      "GET",
      scope ? `/agent-instances?scope=${encodeURIComponent(scope)}` : "/agent-instances",
    ),
  /** What agents have been doing in a project over MCP. */
  agent: (projectId: string) =>
    request<AgentActivity>("GET", `/agent?project=${encodeURIComponent(projectId)}`),
  createProject: (req: CreateProjectRequest) =>
    request<CreateProjectResult>("POST", "/workspace/create", req),
  pickDirectory: () => request<{ dir: string | null }>("POST", "/workspace/pick", {}),
  projects: () => request<ProjectSummary[]>("GET", "/projects"),
  /** Moves a v1 folder's projects to ~/.hx/projects. */
  migrateProject: (dir: string) =>
    request<{ projects: string[] }>("POST", "/projects/migrate", { dir }),
  project: (id: string) => request<ProjectView>("GET", `/projects/${id}`),
  projectGraph: (id: string) => request<ProjectGraph>("GET", `/projects/${id}/graph`),
  facts: (projectId: string, q: FactsQuery = {}) => {
    const params = new URLSearchParams();
    if (q.near) params.set("near", q.near);
    if (q.depth !== undefined) params.set("depth", String(q.depth));
    if (q.file) params.set("file", q.file);
    if (q.query) params.set("query", q.query);
    if (q.includeRetired) params.set("include_retired", "1");
    const qs = params.toString();
    return request<FactsResult>("GET", `/projects/${projectId}/facts${qs ? `?${qs}` : ""}`);
  },
  /** Turns a project's auto-merge on or off; returns the project hex. */
  setAutoMerge: (id: string, enabled: boolean) =>
    request<Hex>("PUT", `/projects/${id}/auto-merge`, { enabled }),
  /** The project repository's recent commits, laid out for the version graph. */
  /** The project's workflows, each step with its average time; `retired` adds retired ones. */
  workflows: (id: string, retired = false) =>
    request<WorkflowView[]>("GET", `/projects/${id}/workflows${retired ? "?retired=1" : ""}`),
  /** Reads the project's workflow files again. */
  syncWorkflows: (id: string) =>
    request<WorkflowSyncResult>("POST", `/projects/${id}/workflows/sync`),
  /** Every open hex's place in its workflow, furthest over its step's average first. */
  workflowInstances: (id: string, ended = false) =>
    request<WorkflowInstancesView>(
      "GET",
      `/projects/${id}/workflow-instances${ended ? "?ended=1" : ""}`,
    ),
  /** Where one hex stands in its workflow. */
  hexWorkflow: (id: string) =>
    request<{ instance: WorkflowInstanceView | null }>("GET", `/hexes/${id}/workflow`),
  versionHistory: (id: string) => request<VersionHistory>("GET", `/projects/${id}/history`),
  /** The branch the project treats as main, and the local branches it could be. */
  baseBranch: (id: string) => request<BaseBranchView>("GET", `/projects/${id}/base-branch`),
  /** Makes `branch` the project's main (`create`: make it from the current main first). */
  setBaseBranch: (id: string, branch: string | null, create = false) =>
    request<BaseBranchView>("PUT", `/projects/${id}/base-branch`, { branch, create }),
  /** Gives a project its repository: forks `seedId` into `dir`, or uses `dir` as it is. */
  setProjectRepo: (id: string, dir: string, seedId?: string) =>
    request<Hex>("PUT", `/projects/${id}/repo`, seedId ? { dir, seedId } : { dir }),
  /** Repository seeds, shared by every project. */
  seeds: (includeRetired = false) =>
    request<SeedView[]>("GET", `/seeds${includeRetired ? "?retired=1" : ""}`),
  createSeed: (req: Omit<CreateSeedRequest, "branch"> & { branch?: string }) =>
    request<SeedView>("POST", "/seeds", req),
  updateSeed: (id: string, patch: UpdateSeedRequest) =>
    request<SeedView>("PATCH", `/seeds/${id}`, patch),
  retireSeed: (id: string) => request<SeedView>("POST", `/seeds/${id}/retire`, {}),
  restoreSeed: (id: string) => request<SeedView>("POST", `/seeds/${id}/restore`, {}),
  recentProjects: () => request<RecentProject[]>("GET", "/projects/recent"),
  /** Opens the project's folder when needed and selects it, in one step. */
  /** Puts a project at the front of the recent list; it selects nothing. */
  projectOpened: (id: string) => request<{ ok: true }>("POST", `/projects/${id}/opened`, {}),
  forgetRecentProject: (dir: string, projectId: string) =>
    request<{ ok: true }>("POST", "/projects/recent/forget", { dir, projectId }),
  hex: (id: string) => request<HexView>("GET", `/hexes/${id}`),
  /** Every searchable hex in a project (up to 1,000), for client-side pickers. */
  projectHexes: (projectId: string) =>
    request<HexSummary[]>("GET", `/hexes?project=${encodeURIComponent(projectId)}&limit=1000`),
  createHex: (req: CreateHexInput) => request<Hex>("POST", "/hexes", req),
  updateHex: (id: string, patch: UpdateHexRequest) => request<Hex>("PATCH", `/hexes/${id}`, patch),
  deleteHex: (id: string) => request<{ deleted: string[] }>("DELETE", `/hexes/${id}`),
  setMeta: (id: string, key: string, value: string) =>
    request<Hex>("PUT", `/hexes/${id}/meta/${encodeURIComponent(key)}`, { value }),
  removeMeta: (id: string, key: string) =>
    request<Hex>("DELETE", `/hexes/${id}/meta/${encodeURIComponent(key)}`),
  /** Archives a finished epic, or unarchives it. */
  setArchived: (id: string, archived: boolean) =>
    request<Hex>("PUT", `/hexes/${id}/archived`, { archived }),
  /** Puts a work hex on its own branch (and switches the working tree to it). */
  startWork: (id: string) => request<Hex>("POST", `/hexes/${id}/branch`, {}),
  openPullRequest: (id: string, opts: { title?: string; description?: string } = {}) =>
    request<Hex>("POST", `/hexes/${id}/pull-requests`, opts),
  mergePullRequest: (id: string) => request<Hex>("POST", `/hexes/${id}/merge`, {}),
  /** Merges a work hex's open pull request. */
  updatePullRequestBranch: (id: string) => request<Hex>("POST", `/hexes/${id}/update-branch`, {}),
  mergeWork: (id: string) => request<Hex>("POST", `/hexes/${id}/merge-work`, {}),
  closePullRequest: (id: string) => request<Hex>("POST", `/hexes/${id}/close`, {}),
  pullRequestDiff: (id: string) => request<PullRequestDiff>("GET", `/hexes/${id}/diff`),
};
