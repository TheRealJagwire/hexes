# Working with Agents

How an AI agent (Claude Code or any MCP client) works with Hexes through the `hexes` MCP server.
Part 1 is the tool reference; Part 2 is a set of skills (repeatable playbooks) built on those tools.

## Setup

Studio serves the MCP server itself over streamable HTTP at `http://localhost:8000/mcp`, in the same
process as the UI, so both share one service. **Start Studio first** (`deno task start`); if it is
not running the `hexes` tools fail to connect. `.mcp.json` registers it:

```json
{ "mcpServers": { "hexes": { "type": "http", "url": "http://localhost:8000/mcp" } } }
```

If Studio is restarted, reconnect with `/mcp` in Claude Code. A stdio entry (`deno task mcp`) still
exists for clients that need a spawned process; it runs as a separate process from Studio, so it
does not share Studio's write lock (the UI still picks up its changes).

Studio updates live: anything an agent writes through these tools appears in an open Studio tab
within a moment, with no refresh. Studio also truncates a project's description to ten lines on the
project screen (the full text is on the hex's own page), so put the essentials first. Its **Hex
map** shows the whole project as a grid of cells coloured by status, placed next to the hexes they
link to; it is for people, with no MCP tool, so a mis-wired dependency shows up there as a hex far
from where it belongs.

**Waking the agent (optional).** `hexes-channel` is a one-way Claude Code channel
(`deno task
channel`, registered in `.mcp.json`). When a person publishes an idea, blesses a design
or spec, or answers a question, it pushes an event into the session naming what was published,
blessed or answered and what became ready. Channels are a research preview, so opt in per session
with `claude
--dangerously-load-development-channels server:hexes-channel`; without the flag the
events are dropped. Use one such session per working tree. An event arrives as:

```text
<channel source="hexes-channel" project_id="hx-hexes-f1a" event="unblocked" blessed="hx-hexes-775" ready="hx-hexes-1a4">
Blessed: spec hx-hexes-775 "Spec the hexes-channel events and server"
Now ready: hx-hexes-1a4 (story) "Detect unblocking transitions between two snapshots"
</channel>
```

or, for an idea:

```text
<channel source="hexes-channel" project_id="hx-hexes-f1a" event="unblocked" published="hx-hexes-3c2">
Published: idea hx-hexes-3c2 "Let people write ideas"
Now ready: none yet
</channel>
```

The channel reports only on the project named in the session's `.hx/project.json` (see below); with
no such file it sends nothing. Finish the step you are on, then run `hexes-plan-work` for a
published idea (one design built on it, then stop for a blessing) or a blessed design, or
`hexes-next-task` for a blessed spec or an answered question. Ignore an answer you gave yourself.

**Which project.** A repository names its project in `.hx/project.json`, committed with the code:

```json
{ "project_id": "hx-hexes-f1a" }
```

Read it from your working directory (or the nearest parent), or call `find_project` with the
directory's absolute path, and pass that `project_id` on every call that takes one. Nothing in Hexes
is "selected": what a person opens in Studio never changes which project an agent works on, and two
sessions in two repositories work side by side. Calls that take only a hex `id` find its project
from the id's prefix (`hx-<prefix>-…`). With no `.hx/project.json`, ask the user which project the
folder belongs to (`list_projects`), then bind it with `set_project_repo`, which writes the file.

In Claude Code the tools appear as `mcp__hexes__<tool_name>`. Every tool returns JSON text; domain
failures (cycle, unknown id, `ready` with unfinished dependencies, a status the kind doesn't use, …)
come back as tool errors with a readable message, so read the message and adjust rather than
retrying blindly.

## Model in one minute

- A **hex** is the single unit of project state: `id`, `kind`, `title`, `description`, `status`,
  `dependsOn`, `emergedFrom`, `meta` (string → string).
- **Ids** look like `hx-<prefix>-<hex>` (e.g. `hx-studio-4a1`). The suffix is 3 hex characters and
  grows by one character when a new hex collides with an existing id (e.g. `hx-realtime-a925`), so
  never assume a fixed length; ids are opaque.
- **Kinds** are `<category>.<qualifier>`. Core kinds: `core.idea`, `core.project`, `core.design`,
  `core.spec`, `core.decision`, `core.gate`, `core.epic`, `core.story`, `core.substory`, `core.bug`,
  `core.question`, `core.fact`. Custom kinds are allowed. `studio.*` kinds are Studio's own (old v1
  files only) and are never carried into `~/.hx/projects`.
- **Where hexes live**: each project in `~/.hx/projects/<id>/data.json` (`HEXES_HOME` moves the
  root), with `meta.repo_path` naming the repository its branches and pull requests run in and
  `meta.schema_version = "2"`. The repository itself holds only `.hx/project.json`, naming its
  project. Older (v1) projects in a repo's `.hx/data.json` are not opened in place: a person moves
  them from Studio's welcome screen (the old file is kept as `.hx/data.json.migrated-v1`), unless
  `HEXES_DIR` pins Studio to one such folder. There is no migrate tool. Never edit the data files
  directly; use the tools.
- **Repositories**: a v2 project created without a folder has no `meta.repo_path`; until it gets one
  (`set_project_repo`, which also writes the folder's `.hx/project.json`), its stories and bugs are
  not ready and branch work is refused, but it can be designed. To give it one, `list_seeds`,
  recommend a seed with a sentence on why it fits, and fork it only once the person agrees: forking
  creates a folder on their disk. Seeds are shared across projects (`~/.hx/seeds/data.json`).
- **Statuses** depend on the kind. Projects, epics, gates and decisions go `blocked` → `ready` →
  `in_progress` → `verified` → `done`. These kinds differ:
  - **Work** (story, substory, bug, custom kinds): `blocked` → `ready` → `in_progress` → `in_review`
    → `merged`. Its pull requests drive the last two: `open_pull_request` sets `in_review`,
    `merge_pull_request` sets `merged`, and closing an unmerged PR goes back to `in_progress`.
    Nobody sets `in_review` or `merged` by hand (they are refused), and work on a branch can't be
    set `done`; `done` is only for work that never had a branch.
  - **Designs and specs**: `blocked` → `in_progress` → `blessed` → `done`. `blessed` replaces
    `ready`: a person has approved it. A blessed design is ready to be broken down; a blessed spec
    is ready to be built, so the work that depends on it unblocks. Only a person blesses, in Studio;
    the MCP tools refuse `blessed`, and nothing is ever blessed automatically.
  - **Questions**: `blocked` → `ready` → `in_progress` → `answered`. `answered` replaces `done` and
    needs a `response`. Answering stores the response on the question (`meta.answer`) and creates a
    `done` `core.decision` holding it (`meta.decision` is its id); whatever depended on the question
    then depends on the decision too. A question is answered once; revise the decision instead.
  - **Ideas** (`core.idea`): `draft` → `published` → `done`. A person writes an idea in Studio or
    the app and publishes it when they want it designed; only they move it, back to `draft` or on to
    `done`. Over MCP you can read ideas, list a published one in `get_ready_hexes`, and depend on
    one, but every write to an idea is refused (create, edit, status, delete, dependencies, meta,
    naming it in `required_by`), and so are `draft` and `published` on any hex. A published idea is
    yours to design: write one `core.design` that depends on the project and the idea, with
    `emerged_from` the idea, and ask the user to bless it. Ideas never wait on dependencies (they
    have no `blocked`).
  - **Facts** (`core.fact`): `known` ↔ `retired`. A fact is one short, durable statement that holds
    true about the project; its title is the statement and its description holds evidence and
    sources. It is created `known` and depends on the project and on every hex it is _about_ (the
    links `get_facts` walks); `emerged_from` is the hex you were working on when you learned it.
    `retired` means it no longer holds; when a new fact replaces it, the new one depends on the old
    one and the old one gets `meta.superseded_by`. Either status can move to the other, by agents as
    well as people. A fact is not work: it never waits on dependencies, never shows in
    `get_ready_hexes`, never gets a branch, and never wakes the channel. Optional `meta.files` is a
    comma-separated list of repo paths it concerns.
  - A dependency is satisfied by `done`, `merged`, `answered`, `blessed`, `published` or `known`.
    `ready` is refused while any dependency is unsatisfied, and satisfying the last one
    auto-promotes blocked dependents to `ready` (designs and specs excepted: they wait for a
    person).
  - **Pull requests** (`core.pull_request`): `pull_requested` → `merged` or `closed`. They are only
    created by `open_pull_request` and only move by `merge_pull_request` / `close_pull_request`.
  - **Agent instances** (`core.agent_instance`): `running` → `ended`. One running session of an
    agent: `meta.model` is the model it runs on, `meta.working_on` the hexes it is on (one id per
    line), and its description what it is doing now. Only `report_agent_status` creates and moves
    them. Studio lists them under its top bar, and leaves them off the hex map.
  - **Workflows** (`core.workflow`, `core.workflow_item`): `available` → `retired`. A workflow is a
    definition of ordered steps (its items), each covering some statuses of the kinds it tracks.
    **Workflow instances** (`core.workflow_instance`, `core.workflow_item_instance`): `running` →
    `ended`. Each open hex of a tracked kind has one workflow instance, and each step it passes
    through one item instance that times it. Studio keeps all four by itself; see
    [Workflows](#workflows).
  - `GET /api/statuses` returns the full table: each status's role and each kind's statuses.
- **Work goes through pull requests.** Work hexes (story, substory, bug, custom kinds) are built on
  their own branch and reach main only by merging a pull request:
  1. `start_work_branch`: Hexes creates `hx/<id>-<slug>` off main, switches the working tree to it,
     records `meta.git_branch` and moves the hex to `in_progress`.
  2. Commit the work on that branch.
  3. `open_pull_request`: a `core.pull_request` hex; the work hex now depends on it and is
     `in_review`.
  4. With **auto-merge** on (the project's `autoMerge` in `get_project`; on by default), step 3
     already merged it: `open_pull_request` comes back `merged`, main has been merged into the other
     outstanding branches, and `meta.auto_merge_result` says what happened. If the merge conflicted
     it comes back `pull_requested` with `meta.merge_conflicts`: resolve on the branch, then merge
     as below. Only a person turns auto-merge on or off, in Studio; the meta tools refuse
     `auto_merge` on a project. With auto-merge off, the user reviews (Studio shows the changes,
     `get_pull_request_diff` too). Only when they say so: `merge_pull_request`. The checked-out
     branch stays as it is, the PR records its merge commit, and the work hex is `merged`: finished,
     with its dependents unblocked. No status change follows.
  - Hexes runs git in the project's own repository. Merges never switch branches: a branch that is
    checked out is merged in place and must have no uncommitted changes to tracked files; any other
    branch is merged without touching a working tree. Git runs in the project's `meta.repo_path`
    (refused with a 409 when it has none); a v1 project's `.hx/` must be in `.gitignore`.
  - Other open PRs do not need updating after a merge: a branch merely behind main merges fine. Each
    merge checks them, and only those that now conflict get `meta.merge_conflicts` (the files).
    `update_pull_request_branch` merges main into such a branch; if that conflicts too, switch to
    the branch, merge main in, resolve, commit, and call it again to clear the flag.
  - A conflicting merge changes nothing in git and names the files. To give up on a PR,
    `close_pull_request` (it is kept as a record, the work stops waiting on it and goes back to
    `in_progress`); open a new one later from the same branch.
  - After a merge, the work hex's page in Studio and the app has a diff view of what landed.
- **Conventions**: projects own ideas, designs, gates and bugs; a design written for an idea also
  depends on that idea; designs own decisions and specs. Gates are the project's milestones and are
  set up before any epic: each depends on the gate before it and on its epics, and every epic
  belongs to one gate. Epics depend on designs, specs and stories; stories may have substories;
  facts depend on the project and on what they are about. A _dependency_ means "must be done first",
  except for a fact, whose dependencies say what it is about. Nothing should depend on a fact as a
  prerequisite.

## Part 1: Tool definitions

Annotations: **R** = read-only (safe to auto-approve), **W** = write, **D** = destructive (gate it).

### Workspace & projects

| Tool                   | Kind | Input                                                      | Purpose                                                                                                                                                                                                                                                                           |
| ---------------------- | ---- | ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `find_project`         | R    | `dir`                                                      | The project a folder belongs to: the nearest `.hx/project.json` at or above `dir`, as `{ project_id, dir, project }`, or `null`. Start here.                                                                                                                                      |
| `create_project`       | W    | `dir`, `title`, `statement=""`, `git_init=true`            | Write `~/.hx/projects/<id>/data.json` with a `core.project` hex (`meta.repo_path = dir`, `meta.schema_version = "2"`) and `dir/.hx/project.json` naming it; `statement` becomes its description.                                                                                  |
| `list_projects`        | R    | –                                                          | Every project in `~/.hx/projects` with epic/story counts. Use it to ask which project a folder with no `.hx/project.json` belongs to.                                                                                                                                             |
| `list_recent_projects` | R    | –                                                          | Projects people opened recently in Studio, newest first, with whether each is still found.                                                                                                                                                                                        |
| `set_project_repo`     | W    | `project_id`, `dir`, `seed_id?`                            | Give a project its repository: fork `seed_id` into `dir` (missing or empty; `origin` renamed `seed`, `meta.repo_ref_hx` set), or use `dir`, an existing git repo. Sets `meta.repo_path` and writes `dir/.hx/project.json`. Recommend a seed and fork only on the person's say-so. |
| `list_seeds`           | R    | `include_retired?`                                         | Repository seeds shared by every project, with their short fit descriptions.                                                                                                                                                                                                      |
| `create_seed`          | W    | `title`, `description`, `git_url`, `branch?`               | Add a seed; keep the description to about 5 lines (stack, what works, good and poor fits).                                                                                                                                                                                        |
| `update_seed`          | W    | `seed_id`, `title?`, `description?`, `git_url?`, `branch?` | Change a seed.                                                                                                                                                                                                                                                                    |
| `retire_seed`          | W    | `seed_id`, `restore?`                                      | Stop offering a seed (or offer it again).                                                                                                                                                                                                                                         |
| `get_project`          | R    | `project_id`                                               | Project screen as data: gates (milestone order), designs, decisions, epics (each with gate, `progress {done,total,pct}`, stories sorted in_review → in_progress → ready → blocked → merged/done).                                                                                 |

### Hexes

| Tool                | Kind | Input                                                                                                                     | Purpose                                                                                                                                                                                  |
| ------------------- | ---- | ------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `get_hex_by_id`     | R    | `id`                                                                                                                      | One hex, all fields.                                                                                                                                                                     |
| `get_hex_view`      | R    | `id`                                                                                                                      | Hex + breadcrumbs + dependencies + dependents + what emerged from it. Best single call for context on one hex.                                                                           |
| `get_breadcrumbs`   | R    | `id`                                                                                                                      | Trail from root to the hex (project › gate › epic …).                                                                                                                                    |
| `search_hexes`      | R    | `project_id?`, `query?`, `kind?`, `status?`, `limit?` (1–200)                                                             | Find hexes by id/title substring, kind, status.                                                                                                                                          |
| `create_hex`        | W    | `project_id`, `kind`, `title`, `description=""`, `status?`, `depends_on=[]`, `required_by=[]`, `emerged_from?`, `meta={}` | Create a hex. `status` defaults to the kind's start (`blocked`, a fact `known`). `required_by` makes existing hexes depend on the new one.                                               |
| `update_hex`        | W    | `id`, `title?`, `description?`                                                                                            | Edit title/description.                                                                                                                                                                  |
| `update_hex_status` | W    | `id`, `status`, `response?`                                                                                               | Move a hex through its kind's lifecycle; finishing it unblocks dependents. `response` is required to set a question `answered`; the result's `meta.decision` is the decision it created. |
| `delete_hex`        | D    | `id`, `confirm: true`                                                                                                     | Permanently delete and scrub references. Deleting a `core.project` deletes the whole project.                                                                                            |

Ideas are read-only here: `create_hex` refuses `core.idea`, and every write tool refuses a target
that is an idea (403, "Ideas belong to people"). Ask the user to change it in Studio instead.

### Readiness & dependency graph

| Tool                                   | Kind | Input                 | Purpose                                                                                                          |
| -------------------------------------- | ---- | --------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `get_ready_hexes`                      | R    | –                     | Hexes that can be picked up (`ready`, or blessed designs) with every dependency satisfied, across every project. |
| `get_ready_hexes_for_project`          | R    | `project_id`          | Same, within one project. The agent's "what next?" query.                                                        |
| `get_hexes_that_depend_on_hex_with_id` | R    | `id`                  | Downstream hexes (what this unblocks).                                                                           |
| `get_hexes_that_this_hex_depends_on`   | R    | `id`                  | Upstream hexes (what this waits on).                                                                             |
| `add_dependency`                       | W    | `id`, `depends_on_id` | `id` now waits on `depends_on_id`. Cycles refused.                                                               |
| `remove_dependency`                    | W    | `id`, `depends_on_id` | Drop that edge.                                                                                                  |

### Branches & pull requests

| Tool                         | Kind | Input                          | Purpose                                                                                                                   |
| ---------------------------- | ---- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| `start_work_branch`          | W    | `id`                           | Put a work hex on `hx/<id>-<slug>` off main and switch to it; safe to repeat.                                             |
| `open_pull_request`          | W    | `id`, `title?`, `description?` | Open a PR for the work hex's branch once it has commits. The work is `in_review`, or `merged` at once with auto-merge on. |
| `merge_pull_request`         | W    | `id` (the PR)                  | Merge into main with a merge commit. Only when the user asks. The work is `merged`.                                       |
| `update_pull_request_branch` | W    | `id` (the PR)                  | Merge main into the PR's branch without switching. Only when it conflicts or asked.                                       |
| `close_pull_request`         | W    | `id` (the PR)                  | Abandon a PR; it is kept, and the work no longer waits on it (back to `in_progress`).                                     |
| `get_pull_request_diff`      | R    | `id` (the PR)                  | File summaries and a compact patch of what it changes.                                                                    |

`get_hex_view` on a work hex includes `workBranch` and `pullRequests`; on a PR, `workHex`.

### Facts

| Tool        | Kind | Input                                                                                   | Purpose                                                                                                                |
| ----------- | ---- | --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `get_facts` | R    | `project_id`, `near?`, `depth?` (1–4, default 2), `file?`, `query?`, `include_retired?` | Facts about the project. With `near`, those within `depth` links of that hex, nearest first, each with the path to it. |

Call `get_facts` with `near` set to a hex before working on it. Links are followed in both
directions but never through the project, since everything depends on it. `file` keeps facts whose
`meta.files` lists that path; `query` matches titles by word prefix, like Studio's search box;
filters combine. Only `known` facts come back unless `include_retired` is set. Record a fact with
`create_hex` (kind `core.fact`) and retire it with `update_hex_status` → `retired`. The same data is
at `GET /api/projects/:id/facts?near=&depth=&file=&query=&include_retired=1`.

### Meta

Meta holds work-tracking values such as `git_branch`, `pr_url`, `desired_language`, `assignee`.

| Tool                                 | Kind | Input                | Purpose                               |
| ------------------------------------ | ---- | -------------------- | ------------------------------------- |
| `add_meta_state_to_hex_with_id`      | W    | `id`, `key`, `value` | Add a key; fails if it exists.        |
| `update_meta_state_to_hex_with_id`   | W    | `id`, `key`, `value` | Change a key; fails if it is missing. |
| `remove_meta_state_from_hex_with_id` | W    | `id`, `key`          | Remove a key.                         |

Add vs. update are strict, so check `meta` on the hex first (or handle the error by switching call).

### Agent instances

| Tool                  | Kind | Input                                                                                 | Purpose                                                         |
| --------------------- | ---- | ------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `report_agent_status` | W    | `project_id`, `agent_id?`, `model?`, `title?`, `description`, `working_on?`, `ended?` | Say what this session is doing; Studio shows it in its top bar. |

The first report leaves out `agent_id` and gives `model` (e.g. `Opus-5-5`, `GPT-6.2-Astra`). It
creates a `core.agent_instance` and returns its id as `agent_id`: keep it for the session and pass
it on every later report. `description` replaces the last one. `working_on` replaces the list of
hexes; leave it out to keep the list.

Never report on its own. Send each report in the same response as your next work tool call, as a
parallel call. A report made on its own is an extra step, and every step re-reads the agent's whole
context: at a report every 20 seconds, that can add up to millions of tokens an hour. A report that
rides along costs about 100 tokens. Report at most once every 20 seconds, and also when you move to
another hex. The first report (to get your `agent_id`) and the last may go alone. Studio shows a
session as quiet after 60 seconds without a report, which is expected during a long step. After 10
minutes it takes the session to have ended at its last report. Send `ended: true` with the last
report. An instance is deleted 24 hours after it ends, so a report with an old `agent_id` can fail:
report again without `agent_id` to start a new instance. The same list is at
`GET /api/agent-instances?scope=<project or hex id>`; leave out `scope` for every project.

### Workflows

| Tool                     | Kind | Input                            | Purpose                                                                 |
| ------------------------ | ---- | -------------------------------- | ----------------------------------------------------------------------- |
| `list_workflows`         | R    | `project_id`, `include_retired?` | Workflows, their steps in order and each step's average time.           |
| `get_workflow_status`    | R    | `id`                             | Where a hex stands: its current step, elapsed time against the average. |
| `get_workflow_instances` | R    | `project_id`, `include_ended?`   | Every open hex's current step, the furthest over its average first.     |
| `sync_workflows`         | W    | `project_id`                     | Read the definitions again after editing a file in `.hx/workflows`.     |

Tracking is automatic. After every change to a project, each open hex (not finished, not archived)
whose kind a workflow lists has a running `core.workflow_instance`, and its status puts it in a
step. Entering a step starts a `core.workflow_item_instance`; leaving it ends that one and records
how long it took (`meta.elapsed_ms`). A finished hex ends its instance; reopening it picks the same
instance up again with a new pass through the step. Deleting the hex deletes its instances. Never
create, move or delete workflow hexes yourself: those calls are refused.

The current step's `elapsedMs` is measured against `averageMs`, the mean of that step's finished
item instances in the same project, and `ratio` is elapsed ÷ average (1.5 means half again as long
as usual; null until the step has finished at least once). Steps marked `waiting` are time spent
waiting (on dependencies, a review, a person) rather than worked.

**Definitions.** Every project has the built-in workflows `work` (story, substory, bug), `design`
(design, spec) and `question`. A repository adds its own, or overrides a built-in by slug, with
`.hx/workflows/<slug>.json`:

```json
{
  "title": "Our work",
  "description": "Stories and bugs, from queued to reviewed.",
  "kinds": ["core.story", "core.bug"],
  "steps": [
    { "key": "queued", "title": "Up next", "statuses": ["blocked", "ready"], "waiting": true },
    { "key": "building", "title": "Building", "statuses": ["in_progress"] },
    { "key": "review", "title": "In review", "statuses": ["in_review"], "waiting": true }
  ]
}
```

- The slug (the file name) and step keys are lowercase letters, digits, `-` and `_`. A step keeps
  its timing history while its key stays the same, so rename titles freely, but not keys.
- Each status belongs to at most one step. A status in no step leaves the hex between steps.
  Finished statuses (`done`, `merged`, …) are refused: reaching one ends the workflow.
- `"kinds": []` switches a workflow off; a file named `work.json` with no kinds turns off the
  built-in `work`.
- A hex follows the first workflow listing its kind, a repository's own before a built-in. Set
  `meta.workflow` on a hex to a slug to have it follow that workflow instead.
- Projects load their workflows on their first change. After editing a file, run `sync_workflows`:
  it reports files it could not use, and keeps what was loaded from them. A workflow or step whose
  definition is gone is retired, with its history.

### Suggested permissions (`.claude/settings.json`)

Auto-allow the read tools; leave writes prompting, and `delete_hex` always prompting.

```json
{
  "permissions": {
    "allow": [
      "mcp__hexes__find_project",
      "mcp__hexes__list_projects",
      "mcp__hexes__list_recent_projects",
      "mcp__hexes__get_project",
      "mcp__hexes__get_hex_by_id",
      "mcp__hexes__get_hex_view",
      "mcp__hexes__get_breadcrumbs",
      "mcp__hexes__search_hexes",
      "mcp__hexes__get_ready_hexes",
      "mcp__hexes__get_ready_hexes_for_project",
      "mcp__hexes__get_hexes_that_depend_on_hex_with_id",
      "mcp__hexes__get_hexes_that_this_hex_depends_on",
      "mcp__hexes__get_facts",
      "mcp__hexes__list_workflows",
      "mcp__hexes__get_workflow_status",
      "mcp__hexes__get_workflow_instances"
    ],
    "ask": ["mcp__hexes__delete_hex"]
  }
}
```

## Part 2: Skills

Each skill is a playbook: when to use it, the steps, and the rules. They can be pasted into
`CLAUDE.md`, or saved as `.claude/skills/<name>/SKILL.md` (the `name`/`description` header is
included for that purpose).

---

### Skill: `hexes-orient`

```markdown
---
name: hexes-orient
description: Get oriented in a Hexes project — find this repository's project from .hx/project.json, its state, and what to work on next. Use at the start of a session or when asked "where are we / what's next".
---

1. Find this session's project: read `.hx/project.json` in the working directory (or the nearest
   parent), or call `find_project` with the directory's absolute path. Its `project_id` is the
   project; pass it on every call that takes one. Nothing in Hexes is "selected", so never look for
   a current project anywhere else.
2. No `.hx/project.json`: `list_projects` and ask the user which project this folder belongs to (or
   whether to start one with `create_project`). Then offer `set_project_repo` with this folder,
   which writes `.hx/project.json`; suggest committing it.
3. `get_project` for the overview: gates (milestones, in order), designs, decisions, epic progress.
4. `get_ready_hexes_for_project` for the actionable queue.
5. Summarize: project statement, the milestones (which are done and which is current: the first gate
   not `done`), epic progress, and the ready hexes (id, kind, title), calling out any published
   ideas waiting for a design. If the project has no gates yet, say so: they are set up (with
   `hexes-plan-work`) before any epic is created. The user can watch changes land in Studio as you
   make them.
6. If `get_project` reports `needsRepository` (a project created without a folder), say so: its
   stories and bugs stay out of the ready list until it has one. Point to `hexes-plan-work`, which
   recommends a repository seed to fork, or the "No repository yet" panel in Studio.

Read-only, except binding the folder in step 2 once the user agrees. Never create or change hexes
while orienting.
```

---

### Skill: `hexes-next-task`

```markdown
---
name: hexes-next-task
description: Pick up and execute the next ready hex, then close it out and report what it unblocked.
---

1. Pick a hex: `get_ready_hexes_for_project` with the `project_id` from `.hx/project.json` (see
   `hexes-orient`). Prefer `core.bug` first, then `core.story`/`core.substory`, then others; within
   a kind, take the one that unblocks the most (`get_hexes_that_depend_on_hex_with_id`). A published
   `core.idea` in the list wants a design: use `hexes-plan-work` to write one, then stop until it is
   blessed. A blessed `core.design` in the list is ready to be broken down: use `hexes-plan-work`
   for it. A blessed `core.spec` is approved: build the work that depends on it, and mark the spec
   `done` once that work is. A ready `core.question` needs the user: ask it, then answer it with
   their words (`update_hex_status` → `answered` with `response`), and report the decision it
   created.
2. Load context: `get_hex_view` (description, breadcrumbs, dependencies), and `get_facts` with
   `near` set to the hex for what is already known around it. Read the linked design/spec/decision
   hexes with `get_hex_by_id` when the description is not self-sufficient.
3. Claim it on its own branch: `start_work_branch` (story, substory, bug, …; it also sets
   `in_progress`). Other kinds: `update_hex_status` → `in_progress`. When a subagent picks up the
   hex, name the subagent after it, as its name or description (whichever the tool takes): the hex's
   id, then its title, e.g. `hx-hexes-a6f Open the folder picker from WSL`. The id comes first, so a
   name the tool shortens still says which hex the agent is on. Report it: `report_agent_status`
   with `working_on` set to the hex, in the same response as your next work call. Your first report
   in the session leaves out `agent_id` and gives your `model`. Keep the `agent_id` it returns.
4. Do the work in the codebase and commit it on that branch.
5. Verify (tests, build, manual check). Then `open_pull_request`; the hex moves to `in_review` by
   itself.
6. If the project has auto-merge on (`autoMerge` in `get_project`, on by default),
   `open_pull_request` already merged it: check it came back `merged` and go on. If it came back
   `pull_requested` with `meta.merge_conflicts`, merge main into the branch, resolve, commit, and
   `merge_pull_request`. With auto-merge off, ask the user to review the pull request; only when
   they say so, `merge_pull_request`, and on a conflict merge main into the branch, resolve, commit
   and retry. Either way the hex becomes `merged` by itself; don't set a status afterwards.
7. Report: what changed, and which hexes became ready (`get_ready_hexes_for_project` before vs.
   after).

Rules:

- Only work on hexes that are `ready` (or blessed designs and specs). If something you need is
  blocked, surface it; do not force it.
- Never bless a design or spec, or invent an answer: these belong to a person. Never create, edit or
  move an idea: ideas belong to a person too.
- Do not mark `done` without the user's or CI's confirmation unless told you may. Never set
  `in_review` or `merged`: pull requests set them.
- Never commit work hexes' changes straight to main, and never merge a pull request unasked (an
  auto-merge by Studio is not you merging). Never change a project's auto-merge setting.
- Work that is discovered mid-task goes in via `hexes-capture-discovery`, not into this hex's scope.
  So does a fact: something durable and non-obvious you learned that the next session would
  otherwise have to rediscover.
- A `<channel source="hexes-channel">` event means a person just unblocked work: finish the current
  step, then start here (or `hexes-plan-work` for a blessed design).
- Keep reporting with `report_agent_status` while you work, but never on its own: send each report
  in the same response as your next work tool call, at most once every 20 seconds and when you move
  to another hex. Send `ended: true` when you finish. A subagent working on a hex reports as its own
  instance.
```

---

### Skill: `hexes-plan-work`

````markdown
---
name: hexes-plan-work
description: Break a goal into hexes (gates → design → spec/decision → epic → stories) with correct dependencies.
---

1. Orient (`hexes-orient`). `search_hexes` for existing hexes covering the goal — never duplicate.
2. Establish the gates before any epic exists. Gates (`core.gate`) are the project's milestones, and
   every epic belongs to one. Read `gates` from `get_project` (in milestone order). If the project
   has none, propose a ladder to the user, for example Started, Viability, Preprod, Prod, Alpha,
   Beta, Release, and agree on it with them before creating anything; milestones are their call.
   Then create the gates in order, each depending on the gate before it, with a one-line
   `description` of what reaching it means. The first is `ready` (nothing to wait on); the rest stay
   `blocked`. If gates exist, use them; add or change one only when the user asks. Gates come first
   even when you only write a design now: the design's epics will need them.
3. If `get_project` reports `needsRepository`, the project has nowhere to build its stories yet.
   `list_seeds`, pick the seed whose short description best fits the project, and recommend it to
   the user in a sentence (why it fits, and the folder you would fork it into); offer "use an
   existing folder" as the alternative. Call `set_project_repo` (with `seed_id` to fork) only once
   they agree: forking creates a folder on their disk, and it writes `.hx/project.json` there.
   Planning (gates, designs, specs) can go ahead meanwhile; the stories just won't be ready until
   there is a repository.
4. Create top-down, capturing each returned id:
   - `core.design` (depends_on: [project_id]), left `blocked` (or `in_progress` while you draft it).
     Ask the user to bless it in Studio; you cannot. Break down only designs that are `blessed`. For
     a published `core.idea`, write exactly one design that depends on the project **and** the idea,
     with `emerged_from` the idea, write it in full, ask for a blessing, and stop: nothing below the
     design until it is blessed. Never change the idea itself.
   - `core.spec` / `core.decision` (depends_on: [design]); they stay `blocked` until it is blessed.
     Write each spec in full in its `description`, then ask the user to bless it too; work that
     depends on a spec stays `blocked` until they do.
   - `core.story` hexes: concrete, independently verifiable, one outcome each; `core.substory` for
     steps.
   - `core.epic` (depends_on: its design, specs, and stories; `required_by: [gate_id]`, the gate
     from step 2 it counts toward: the earliest unfinished gate it is needed for, or the one the
     user names). Never create an epic without a gate; if none fits, ask the user rather than
     inventing one.
5. Always pass `project_id`, the one `.hx/project.json` names. Use `depends_on` for prerequisites
   and `required_by` to hook a new hex into an existing one (e.g. a new story required by an
   existing epic).
6. Statuses: leave `blocked` when there are unfinished dependencies; use `ready` only when every
   dependency is satisfied (`done`, `merged`, `answered` or `blessed`; otherwise the call is
   refused). Hexes with no dependencies can be `ready`. Designs and specs are never `ready`;
   questions are never `done`; work is never created `in_review` or `merged` (its pull requests set
   those).
7. Put acceptance criteria in `description`; put tooling facts (`desired_language`, `git_branch`) in
   `meta`.
8. When a hex will touch the codebase (stories, substories, bugs, and specs that pin down code), end
   its `description` with a `## Files` section listing every file the work is expected to create,
   modify, delete, copy, move or rename, one per line, paths relative to the repository root:

   ```markdown
   ## Files

   - create `src/shared/search.ts`: matching and ranking
   - modify `src/client/screens/Project.tsx`: mount the search box in the header
   - delete `src/client/lib/old-search.ts`
   - copy `tests/fixtures/state.json` → `tests/fixtures/state-v2.json`
   - move `tests/graph_test.ts` → `tests/shared/graph_test.ts`
   - rename `src/client/Hex.tsx` → `src/client/HexScreen.tsx`
   ```

   Look in the codebase first so the paths you modify, delete, copy, move or rename really exist;
   mark a path you are unsure of with "(likely)". Leave the section out of designs, decisions, epics
   and gates, and out of any hex that changes no files.
9. Finish with `get_project` and show the user the resulting tree, gates first with the epics under
   each, and `get_ready_hexes_for_project`.

Never create `core.pull_request` hexes: they come from `open_pull_request` when work is done.

Facts (`core.fact`) are not part of a plan: they record what is known, never a prerequisite, so
never make a design, spec, story or gate depend on one. `get_facts` near the design or epic you are
planning for before writing hexes, and let what it returns shape them.

Rules: titles are short and imperative; one hex = one atomic unit; fix wiring with `add_dependency`
/ `remove_dependency` rather than deleting and recreating.
````

---

### Skill: `hexes-capture-discovery`

```markdown
---
name: hexes-capture-discovery
description: Record a bug, question, decision, fact or follow-up discovered while working on another hex.
---

1. Identify the hex you were working on (`current_id`) and its project (the one `.hx/project.json`
   names).
2. `search_hexes` (query on key words, same project) to avoid duplicates; for a fact, also
   `get_facts` with `query`.
3. `create_hex` with:
   - kind: `core.bug` (defect), `core.question` (needs an answer from the user), `core.decision`
     (choice made or needed), `core.fact` (something durable you learned), or `core.story`
     (follow-up work). A question is created open (`blocked` or `ready`); it is answered later with
     `update_hex_status` → `answered` and the user's `response`, which records the decision for you,
     so don't also create one;
   - `emerged_from: current_id`;
   - `description`: what was observed, how to reproduce, and why it matters;
   - `depends_on`/`required_by` only if it truly gates something (e.g. `add_dependency` so the
     current hex waits on a bug that blocks it). Otherwise leave it unwired. A fact is the
     exception: it always depends on the project and on the hexes it is about, and nothing ever
     depends on it.
4. A fact is one sentence (about 140 characters) that will still hold later and isn't obvious from
   the code, a design or a spec: a constraint, a gotcha, a convention that bit you. Put the evidence
   in its `description` and repo paths in `meta.files`. Don't record what a design or spec already
   says, a step you just took, or a list: one fact per hex. When a fact stops being true, set it
   `retired`; if a new fact replaces it, the new one depends on the old one and the old one gets
   `meta.superseded_by`.
5. If it blocks the current hex, move the current hex back to `blocked` with `update_hex_status`
   after wiring the dependency.
6. Tell the user the new id and one-line summary.
```

---

### Skill: `hexes-triage`

```markdown
---
name: hexes-triage
description: Audit the graph for stale, mis-wired or stuck hexes and propose fixes.
---

1. `get_project` for the project `.hx/project.json` names, then `search_hexes` (with its
   `project_id`) by status (`in_progress`, `in_review`, `blocked`, `verified`) to list each bucket.
2. For each `blocked` hex, `get_hexes_that_this_hex_depends_on`: flag ones whose dependencies are
   all `done` (should be ready) and ones waiting on dependencies that are themselves stuck.
3. Flag `in_progress` hexes with no `git_branch`/owner meta, and `verified` epics, gates or
   decisions awaiting `done`. Flag work hexes on a branch with no open pull request, and `in_review`
   work whose pull request has waited a long time: each needs a review, a merge or a close.
4. Flag `core.question` hexes not yet `answered`, and `core.design` / `core.spec` hexes not yet
   `blessed` whose dependencies are all satisfied: they need a human. Flag any design or spec still
   marked `ready` (data from before blessing existed). Flag published `core.idea` hexes that no
   design depends on yet: they are waiting for one.
5. Flag a project with epics but no gates, and any epic no gate depends on: each epic should count
   toward one milestone. Propose the gate for each (`add_dependency` from the gate to the epic), and
   propose setting up gates first, with the user, if there are none.
6. Present findings as a list with a proposed action each. Apply only what the user approves, using
   `update_hex_status`, `add_dependency`, `remove_dependency`, `update_hex`.
```

---

### Skill: `hexes-cleanup`

```markdown
---
name: hexes-cleanup
description: Delete hexes safely, with explicit user confirmation.
---

1. `get_hex_view` on the target. Show the user its title, kind, and
   `get_hexes_that_depend_on_hex_with_id` (references to it will be scrubbed from those hexes).
2. If the kind is `core.project`, warn that every hex in the project is deleted. Do not proceed
   without an explicit, specific yes.
3. Prefer non-destructive alternatives when they fit: `update_hex_status` or `remove_dependency`.
4. Only after confirmation: `delete_hex` with `confirm: true`. Never batch deletes in a loop without
   confirming the list first.
```

---

## Conventions for agents

- **Read before write.** Use `get_hex_view` / `search_hexes` before creating or changing anything.
- **Ids are opaque.** Never invent one; take it from a tool result.
- **Status is the contract.** Keep it truthful: `in_progress` when you start; for work, opening and
  merging its pull request set `in_review` and `merged`; for other kinds, `verified` when checked
  and `done` when accepted. Dependents unblock on `done`, `merged`, `answered` or `blessed`.
- **Prefer small, linked hexes** over large descriptions; wire real dependencies, not hopeful ones.
- **Fetch facts before you work, record them as you learn.** `get_facts` near the hex first. When
  you learn something durable and non-obvious, record one `core.fact` about the hexes it concerns;
  retire facts that stop holding rather than deleting them.
- **Report while you work, alongside your work.** Send `report_agent_status` in the same response as
  your next work tool call, never on its own, at most once every 20 seconds and when you move to
  another hex, so people can see in Studio what every running agent is doing; `ended: true` when you
  finish.
- **Tell the user** the ids you touched and what changed when you finish.
