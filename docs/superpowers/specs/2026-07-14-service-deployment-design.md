# Service Deployment Design

## Goal

Add a Linux service deployment module inspired by Spug. A user can create a release, select multiple servers, choose a reusable script or enter a one-off script, and deploy either a file/directory from a controlled Dashboard-local directory or a file uploaded while creating the release. Each server receives and verifies the artifact before executing the script. Servers run concurrently and fail independently.

## Scope

The first version provides:

- One immutable release record per deployment attempt configuration.
- A reusable Shell script library plus one-off scripts.
- Dashboard-local files/directories and release-time file uploads.
- Linux targets using `/bin/sh`.
- Concurrent per-server execution with persisted progress, output, and results.
- Release history that can be copied into a new release.

The first version does not provide reusable application templates, approval workflows, scheduling, cancellation, automatic retry, rollback, Windows targets, or Git repository checkout.

## Architecture

The feature is independent from scheduled tasks and has four components:

1. **Release management** stores the selected servers, artifact source, target path, script selection, execution settings, and aggregate status. A release snapshots the script name and content when it is created so later script-library edits do not rewrite history.
2. **Script library** stores reusable user-owned Shell scripts. A release can instead contain a one-off Shell script.
3. **Release executor** prepares the source, transfers it, verifies it, executes the script, and persists a result for each target server. It runs at most ten target workers concurrently. A target failure never cancels another target.
4. **Agent capability adapter** extracts the existing structured `TaskTypeExec` and `TaskTypeFsTransfer` behavior from MCP-specific controllers into reusable internal services. Deployments use the same IOStream transport, timeouts, structured exit results, and SHA-256 verification, but they do not depend on the MCP enable switch.

No Agent protocol change is required. The Dashboard rejects an unsupported Agent version before dispatch instead of sending a task that an old Agent cannot understand.

## Data Model

### DeployScript

- Common ownership and timestamps
- Name
- Content
- Description

Scripts are visible and mutable only to their owner, except that administrators can inspect all records under the existing administrative permission model.

### DeployRelease

- Common ownership and timestamps
- Name
- Source type: `local_path` or `upload`
- Source path used internally by the Dashboard
- Original source name shown to users
- Source kind: file or directory
- Target path
- Script source: library or inline
- Script ID when selected from the library
- Script name snapshot
- Script content snapshot
- Timeout seconds, constrained to 1–3600 and defaulting to 300
- Aggregate status
- Started and finished timestamps
- Aggregate error for failures that occur before target dispatch

Aggregate statuses are `pending`, `running`, `succeeded`, `partially_failed`, and `failed`. A release is immutable after creation except for execution state. Copying a release creates a new pending release.

### DeployReleaseTarget

- Release ID
- Server ID
- Server name snapshot
- Status
- Current phase
- Bytes transferred
- Artifact SHA-256
- Script exit code
- Standard output and standard error
- Output-truncated flags
- Started and finished timestamps
- Error message

Target statuses are `pending`, `running`, `succeeded`, and `failed`. Phases are `waiting`, `preparing`, `transferring`, `verifying`, `extracting`, `executing`, and `finished`.

Each stdout and stderr value is capped at 1 MiB. A truncation flag tells the UI when more output existed.

## Artifact Storage and Lifecycle

Release-time uploads are stored under:

`data/deploy/uploads/<user-id>/<random-id>/`

The Dashboard generates the stored filename. The browser-provided filename is display-only and cannot influence a filesystem path. An upload belongs to exactly one release, remains available so the release can be copied and run again, and is removed when that release is deleted. Copying an uploaded release creates a physical copy under the new release's random directory before committing the new database record, so deleting either release cannot break the other.

Dashboard-local sources are available only to administrators. They must resolve below the configured `deploy_local_root`, which defaults to `data/deploy/sources`. Validation resolves absolute paths and symlinks both when creating and when running a release; the resolved source must remain inside the resolved root and be readable.

A normal file is transferred directly to the requested complete target path. A local directory is archived as a gzip-compressed tar containing the directory contents, not the outer directory name. The archive is transferred to a randomized remote path under `/tmp`, verified, extracted into the target directory, and removed. Archive creation emits only relative entries and rejects entries or symlink targets that escape the source tree.

The source file, or a packed directory, must not exceed the existing 100 MiB transfer protocol limit. Upload requests enforce the limit while streaming and remove partial files after errors.

## Execution Flow

`RunRelease` atomically changes a release from `pending` to `running`. Only the transaction that performs this transition starts an executor, making repeated Run requests idempotent.

For each target, with at most ten targets active at once, the executor:

1. Revalidates ownership, server access, online state, and Agent capability.
2. Opens the source file or prepares the directory archive and computes its size and SHA-256.
3. Transfers a file directly to its target path, or transfers a directory archive to a randomized remote temporary path.
4. Compares the Agent-reported size and SHA-256 with the prepared artifact.
5. For a directory, invokes `mkdir` and `tar` using structured executable/argument fields, then removes the temporary archive. User paths are never interpolated into Shell command strings.
6. Runs `/bin/sh -s`, provides the script snapshot through stdin, and applies the release timeout.
7. Persists the structured exit result, capped output, duration, and final target status.

The script receives:

- `NEZHA_RELEASE_ID`
- `NEZHA_RELEASE_NAME`
- `NEZHA_SERVER_ID`
- `NEZHA_SERVER_NAME`
- `NEZHA_SOURCE_NAME`
- `NEZHA_TARGET_PATH`

For file targets, the working directory is the target file's parent directory. For directory targets, it is the target directory.

After every target reaches a terminal state, the executor sets the aggregate status:

- All targets succeeded: `succeeded`
- At least one succeeded and at least one failed: `partially_failed`
- No target succeeded: `failed`

At Dashboard startup, any persisted `running` release and target is marked failed with an interruption error. The first version does not attempt to resume an in-memory transfer or command after process restart.

## Error Handling

Missing or unreadable sources, path-policy violations, size-limit violations, offline servers, old Agents, stream failures, checksum mismatches, extraction failures, non-zero script exits, and timeouts fail only the affected target once dispatch has begun. A source preparation error common to every target marks all pending targets failed without contacting Agents.

A release in `running` state cannot be edited or deleted. Historical releases are read-only. Users create a new attempt by copying a historical release and running the new pending record.

## API

Script endpoints:

- `GET /api/v1/deploy/scripts`
- `POST /api/v1/deploy/scripts`
- `PATCH /api/v1/deploy/scripts/:id`
- `POST /api/v1/batch-delete/deploy/scripts`

Release endpoints:

- `GET /api/v1/deploy/releases`
- `POST /api/v1/deploy/releases`
- `GET /api/v1/deploy/releases/:id`
- `POST /api/v1/deploy/releases/:id/run`
- `POST /api/v1/batch-delete/deploy/releases`

Release creation uses multipart form data in both source modes. The `metadata` part contains JSON. The `file` part is required only for an upload source. Keeping one request format makes validation and upload cleanup atomic from the caller's perspective.

The list response contains release summaries. The detail response contains the release, its target results, phases, progress, and logs. The UI polls detail every two seconds while a release is running and stops after a terminal aggregate status.

## Authorization and Security

- A normal user sees and manages only their own scripts and releases.
- An administrator can see all records.
- Every selected server must belong to the release owner or be administratively accessible under existing `HasPermission` rules.
- Running a release requires server write and server execution scopes. A server-limited PAT must cover every selected server.
- Dashboard-local paths are administrator-only and confined to `deploy_local_root` after symlink resolution.
- Release uploads reject traversal names and never use an untrusted name on disk.
- Script content, source paths, and execution logs are not exposed across users.
- Structured command execution is used for preparation and extraction. The only Shell input is the explicitly selected or entered release script.
- A release snapshots target server names and script content for auditability, but authorization is revalidated against current ownership before execution.

## Frontend

The sidebar gains **Service Deployment**, opening a page with two tabs.

### Releases

The release table supports status filtering, create, copy, delete, run, and detail actions. A four-step creation form contains:

1. Basic information: name, source mode, local path or upload, target path, and timeout.
2. Server selection: searchable multi-select with online and Agent-capability indicators.
3. Script selection: reusable script library or one-off script editor.
4. Confirmation: a read-only summary before creating the pending release.

The detail view shows aggregate progress and one expandable row per target. Each row displays the current phase, bytes transferred, duration, result, and captured output.

### Script Library

The script tab supports creating, editing, and deleting named Shell scripts with an optional description. A script currently referenced by history can still be edited or deleted because releases contain immutable snapshots.

## Testing

Backend tests cover:

- Script and release CRUD, ownership isolation, and administrator visibility.
- Current server ownership and PAT server whitelist enforcement.
- Local-root confinement, symlink escape, upload filename traversal, partial-upload cleanup, and size limits.
- Immutable script snapshots.
- Atomic run transition and duplicate Run requests.
- Agent simulation for transfer frames, size/SHA-256 verification, directory extraction, environment variables, stdin script execution, and structured exit results.
- Independent mixed results across concurrent online, failing, and offline targets.
- Unsupported Agents, timeouts, non-zero exits, checksum mismatch, and startup recovery.
- Upload-copy cleanup behavior and the prohibition on deleting running releases.

Frontend tests cover:

- Four-step validation and source-mode switching.
- Server selection and capability warnings.
- Library-script and inline-script switching.
- Upload progress, creation, run errors, and success feedback.
- Detail polling, phase display, per-target logs, and polling termination.
- Copying a historical release into an independent pending release.

## Acceptance Criteria

- An administrator can deploy a file or directory from the configured Dashboard-local root; an authorized user can upload a file while creating a release.
- A user can select multiple compatible Linux servers and a reusable or one-off Shell script.
- Each server receives and verifies the artifact before the script runs.
- Target servers run concurrently, and one failure does not block other targets.
- The UI continuously shows aggregate and per-server progress, output, and final results.
- Release history is isolated by owner, immutable, auditable, copyable, and safe to execute again as a new release.
