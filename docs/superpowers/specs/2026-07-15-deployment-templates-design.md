# Deployment Templates and Per-Server Scripts Design

## Goal

Extend service deployment with reusable templates. A template stores a target path and a server-to-script mapping. A release created from a template may override the target path, add or remove servers, and replace any server's script. Every release target stores an immutable script snapshot and exposes its own execution details.

## Scope

This change adds:

- Reusable user-owned deployment templates.
- One selected library script or one inline script per template server.
- Temporary per-release changes to servers, target path, and scripts.
- Per-target script snapshots and template-difference metadata.
- Per-server script and execution details in release history.

It does not add approvals, scheduling, rollback, Git checkout, Windows execution, or automatic retry.

## Data Model

### DeployTemplate

- Common ownership and timestamps
- Name
- Description
- Target path

### DeployTemplateTarget

- Common ownership and timestamps
- Template ID
- Server ID
- Server name snapshot
- Script source: `library` or `inline`
- Library script ID when applicable
- Script name
- Inline script content when applicable

The pair `(template_id, server_id)` is unique. A template must contain at least one target.

### DeployRelease

Add:

- Template ID, nullable for compatibility with existing releases
- Template name snapshot

The release-level script fields remain readable for backward compatibility with existing records but are no longer used for newly created template-based releases.

### DeployReleaseTarget

Add:

- Script source
- Library script ID
- Script name snapshot
- Script content snapshot
- Template target ID, nullable
- Change kind: `unchanged`, `script_replaced`, `server_added`, or `server_removed`

Removed servers are not executable targets, so the release stores their IDs in a release-level removed-target snapshot used only by the detail view. Executable target rows cover unchanged, replaced, and newly added servers.

## Template Lifecycle

A user can list, create, edit, copy, and delete templates. Administrators retain the existing cross-owner visibility behavior. Template writes validate:

- The caller currently has access to every selected server.
- Every server occurs once.
- Every target has a valid script source.
- A library script exists and is accessible to the caller.
- An inline script has a name and non-empty content.
- Script content does not exceed 1 MiB.
- The target path is an absolute Linux path.

Deleting a template deletes its template-target rows but never modifies releases or release targets.

## Release Creation

The creation form begins by selecting a template. The backend loads the template as the baseline. The client may submit a changed target path and a `targets` array containing the final executable mapping.

For every submitted target, the backend revalidates server access and resolves the script:

- `library`: reload the current script by ID, check permission, and copy its name/content.
- `inline`: validate and copy the submitted name/content.

The backend compares the final mapping with the template mapping and records `unchanged`, `script_replaced`, or `server_added`. Template servers missing from the final mapping are recorded in the release's removed-target snapshot.

The artifact behavior remains unchanged: administrators may use a path under `deploy_local_root`; authorized users may upload a file while creating the release.

Existing non-template release records remain readable and executable. New UI creation requires a template.

## Execution

The executor no longer reads `DeployRelease.ScriptContent` for new releases. It reads the script snapshot from each `DeployReleaseTarget` and executes `/bin/sh -s` independently for that target after transfer and verification.

Each target receives the existing environment variables plus:

- `NEZHA_TEMPLATE_ID`
- `NEZHA_TEMPLATE_NAME`

Authorization, transfer deadlines, Linux/Agent capability validation, ten-worker concurrency, checksum verification, output limits, and aggregate status behavior remain unchanged.

## API

Template endpoints:

- `GET /api/v1/deploy/templates`
- `POST /api/v1/deploy/templates`
- `GET /api/v1/deploy/templates/:id`
- `PATCH /api/v1/deploy/templates/:id`
- `POST /api/v1/deploy/templates/:id/copy`
- `POST /api/v1/batch-delete/deploy/templates`

Release creation metadata adds:

- `template_id`
- `target_path`
- `targets[]`

Each target contains `server_id`, `script_source`, and either `script_id` or `script_name` plus `script_content`.

Template and release mutation endpoints require server write and execution scopes. Read endpoints require server read scope. Server-limited PATs must cover every target server.

## Frontend

The Service Deployment page has three tabs:

1. **Templates**: list, create, edit, copy, and delete.
2. **Releases**: create from template, run, copy, delete, filter, and inspect.
3. **Script Library**: existing reusable script management.

The template editor provides a searchable multi-server selector and a mapping row per selected server. Each row switches between a library script selector and an inline script editor.

The release form:

1. Selects a template and loads its target path and mappings.
2. Allows per-release server and script changes.
3. Selects a local or uploaded artifact.
4. Shows a final per-server execution plan before saving.

Release detail shows, for each server:

- Server name and current availability.
- Script name, source, and immutable snapshot.
- Difference from the template.
- Phase, transferred bytes, checksum, exit code, duration, stdout, stderr, truncation, and error.

## Error Handling

- A missing or unauthorized template, server, or library script rejects the write.
- Duplicate servers or script-less targets reject the write.
- Template changes after release creation do not affect the release.
- Deleted templates and scripts do not break historical release detail or execution.
- Server ownership and operator role are revalidated during execution as before.
- One target failure does not cancel other targets.

## Verification

Backend coverage should include template ownership, unique targets, script resolution, inline limits, snapshot immutability, temporary overrides, deleted dependencies, and mixed per-server execution results.

Frontend coverage should include template editing, per-row script selection, release overrides, final execution-plan review, detail differences, and polling of independent target states.

Production verification requires successful Dashboard and admin frontend builds. Automated test execution remains subject to the workspace's CGO/SQLite toolchain availability and the user's explicit testing preference.

## Acceptance Criteria

- A user can save a template containing a target path and multiple servers, each with its own library or inline script.
- A release can load a template and temporarily alter servers, scripts, and target path.
- Every release target stores and executes its own immutable script snapshot.
- Template or script edits/deletion do not alter historical releases.
- Release detail exposes each server's actual script, template difference, progress, logs, duration, and result.
