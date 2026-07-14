# Deployment Templates Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add reusable deployment templates with a per-server library or inline script mapping, copy that mapping into immutable release-target snapshots, and display each server's actual script and execution details.

**Architecture:** Normalize templates into a template row and target rows. Resolve all library scripts on the backend when saving templates and releases, snapshot scripts into release targets, and make the existing executor consume target-local scripts. Extend the existing Service Deployment page with a Templates tab and reuse one server-script mapping editor for templates and release overrides.

**Tech Stack:** Go, Gin, GORM/SQLite, React, TypeScript, SWR, existing Agent exec/transfer protocol.

**Verification Note:** The user explicitly requested no automated test execution in this workspace after the CGO/SQLite baseline failure. Implementation will use formatting, backend compilation, frontend production build, diff review, and code review as the verification gates.

---

### Task 1: Template and Per-Target Script Models

**Files:**
- Modify: `model/deploy.go`
- Modify: `service/singleton/singleton.go`

- [ ] Add `DeployTemplate` with name, description, and target path.
- [ ] Add `DeployTemplateTarget` with template/server identity and library-or-inline script fields plus a unique composite index.
- [ ] Add template snapshot and removed-server snapshot fields to `DeployRelease`.
- [ ] Add script snapshot, template target, and change-kind fields to `DeployReleaseTarget`.
- [ ] Add forms for templates and target mappings.
- [ ] Register new models in `AutoMigrate` and format Go files.
- [ ] Compile the affected packages without running tests.
- [ ] Commit: `feat: add deployment template models`.

### Task 2: Template CRUD and Authorization

**Files:**
- Create: `cmd/dashboard/controller/deploy_template.go`
- Modify: `cmd/dashboard/controller/controller.go`
- Modify: `cmd/dashboard/controller/scope_doc.go`

- [ ] Implement list/detail/create/update/copy/batch-delete handlers.
- [ ] Resolve every target server through current server permission rules.
- [ ] Resolve library scripts from the database and validate ownership; validate inline scripts and the 1 MiB limit.
- [ ] Replace template targets transactionally and reject duplicates or empty mappings.
- [ ] Register read routes under server-read scope and mutation routes under server-write plus server-exec scopes.
- [ ] Document route scopes and compile the Dashboard.
- [ ] Commit: `feat: add deployment template APIs`.

### Task 3: Release Snapshots and Execution

**Files:**
- Modify: `cmd/dashboard/controller/deploy_release.go`
- Modify: `cmd/dashboard/controller/deploy_executor.go`
- Modify: `model/deploy.go`

- [ ] Change release metadata to accept `template_id` and final `targets[]`.
- [ ] Load and authorize the template, resolve each target script, compare final targets with the template, and snapshot scripts/change kinds into target rows.
- [ ] Persist removed template server IDs for detail rendering.
- [ ] Preserve backward-compatible execution for old release records that only contain a release-level script snapshot.
- [ ] Copy template and per-target snapshots when copying a release.
- [ ] Execute target-local scripts and inject template environment variables.
- [ ] Compile the Dashboard and commit: `feat: execute per-server deployment scripts`.

### Task 4: Template and Mapping Frontend

**Files:**
- Modify: `admin-frontend/src/types/deploy.ts`
- Modify: `admin-frontend/src/api/deploy.ts`
- Create: `admin-frontend/src/components/deploy-target-mapping.tsx`
- Create: `admin-frontend/src/components/deploy-template-dialog.tsx`
- Modify: `admin-frontend/src/routes/deploy.tsx`
- Modify: `admin-frontend/src/locales/zh-CN/translation.json`
- Modify: `admin-frontend/src/locales/en/translation.json`

- [ ] Add template and per-target script types and API functions.
- [ ] Build a reusable mapping editor with server search/multi-select, compatibility labels, and a library/inline script selector per row.
- [ ] Add Templates as the first Service Deployment tab with create/edit/copy/delete actions.
- [ ] Change release creation to select a template, load mappings, allow temporary changes, select the artifact, and review the final per-server plan.
- [ ] Keep upload progress and existing release status filtering.
- [ ] Add Chinese and English strings for all newly introduced template UI.
- [ ] Format frontend files and run the production build.
- [ ] Commit: `feat: add deployment template dashboard`.

### Task 5: Per-Server Release Detail and Final Verification

**Files:**
- Modify: `admin-frontend/src/routes/deploy.tsx`
- Modify only implementation files required by build or review findings.

- [ ] Show each target's script name, source, immutable content, and template difference in release detail.
- [ ] Show removed template servers separately from executable target rows.
- [ ] Run `gofmt` on changed Go files.
- [ ] Run `go build ./cmd/dashboard`.
- [ ] Run `npm run build` in `admin-frontend`.
- [ ] Run `git diff --check` and inspect that runtime/user files are not staged.
- [ ] Request code review and fix Critical/Important findings.
- [ ] Commit final fixes and push `codex/ai-ops-model` to `gogs`.
