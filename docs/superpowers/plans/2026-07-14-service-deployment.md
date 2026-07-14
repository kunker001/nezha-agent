# Service Deployment Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a Linux service deployment module with reusable/inline scripts, Dashboard-local or uploaded artifacts, multi-server concurrent execution, and persisted per-server results.

**Architecture:** Add deployment domain models and REST handlers, factor the existing Agent exec/transfer protocol into a reusable internal service, and run each release through a bounded worker executor. The React admin page creates immutable release records and polls persisted target progress.

**Tech Stack:** Go 1.24, Gin, GORM/SQLite, gRPC IOStream, React 19, TypeScript, SWR, react-hook-form, Zod, Vitest.

---

## File Map

- `model/deploy.go`: deployment enums, database entities, response shapes, and forms.
- `model/config.go`: `deploy_local_root` setting and default.
- `service/rpc/agent_call.go`: public deployment-safe structured Agent exec entry point.
- `service/rpc/io_stream.go`: deployment stream purpose.
- `cmd/dashboard/controller/agent_transfer.go`: reusable Dashboard-to-Agent upload implementation extracted from MCP transfer code.
- `cmd/dashboard/controller/deploy_artifact.go`: upload persistence, local-root validation, directory archiving, hashing, and cleanup.
- `cmd/dashboard/controller/deploy_script.go`: script CRUD.
- `cmd/dashboard/controller/deploy_release.go`: release CRUD, authorization, and run entry point.
- `cmd/dashboard/controller/deploy_executor.go`: bounded fan-out and per-target phase machine.
- `cmd/dashboard/controller/controller.go`: routes.
- `service/singleton/singleton.go`: migrations.
- `cmd/dashboard/main.go`: startup recovery hook.
- `admin-frontend/src/types/deploy.ts`: deployment types and form types.
- `admin-frontend/src/api/deploy.ts`: multipart and JSON API client.
- `admin-frontend/src/components/deploy-release-form.tsx`: four-step release form.
- `admin-frontend/src/components/deploy-release-detail.tsx`: polling target detail.
- `admin-frontend/src/components/deploy-script-dialog.tsx`: script editor.
- `admin-frontend/src/routes/deploy.tsx`: releases/scripts tabs and tables.
- `admin-frontend/src/main.tsx`, `admin-frontend/src/components/sidebar.tsx`: navigation.
- `admin-frontend/src/locales/{zh-CN,en}/translation.json`: release labels.

### Task 1: Domain Models, Configuration, and Migration

**Files:**
- Create: `model/deploy.go`
- Create: `model/deploy_test.go`
- Modify: `model/config.go`
- Modify: `model/config_test.go`
- Modify: `service/singleton/singleton.go`

- [ ] **Step 1: Write failing model and configuration tests**

```go
func TestDeployReleaseBeforeCreateSnapshotsServerIDs(t *testing.T) {
    release := DeployRelease{ServerIDs: []uint64{9, 2}}
    require.NoError(t, release.BeforeSave(nil))
    assert.JSONEq(t, `[9,2]`, release.ServerIDsRaw)
}

func TestConfigDefaultsDeployLocalRoot(t *testing.T) {
    cfg := readTestConfig(t, "")
    assert.Equal(t, filepath.Clean("data/deploy/sources"), cfg.DeployLocalRoot)
}
```

- [ ] **Step 2: Run tests and verify RED**

Run: `go test ./model -run 'TestDeploy|TestConfigDefaultsDeployLocalRoot'`

Expected: FAIL because deployment entities and `DeployLocalRoot` do not exist.

- [ ] **Step 3: Implement entities and defaults**

Define typed constants for source/script/status/phase values, `DeployScript`, `DeployRelease`, and `DeployReleaseTarget`. Implement `BeforeSave`/`AfterFind` JSON conversion for server IDs. Add `DeployLocalRoot string` with `koanf:"deploy_local_root"` and default it to `data/deploy/sources` during config read. Add all three entities to `AutoMigrate`.

- [ ] **Step 4: Run model tests and commit**

Run: `go test ./model ./service/singleton`

Expected: PASS.

Commit: `git commit -am "feat: add deployment domain models"`

### Task 2: Deployment-Safe Agent Operations

**Files:**
- Modify: `service/rpc/mcp_rpc.go`
- Modify: `service/rpc/mcp_rpc_test.go`
- Modify: `service/rpc/io_stream.go`
- Create: `cmd/dashboard/controller/agent_transfer.go`
- Create: `cmd/dashboard/controller/agent_transfer_test.go`
- Modify: `cmd/dashboard/controller/mcp_transfer.go`

- [ ] **Step 1: Write failing tests for MCP-independent calls and transfers**

```go
func TestCallAgentForDeployBypassesMCPKillSwitch(t *testing.T) {
    SetMCPKillSwitchObserver(func() bool { return true })
    // Attach a fake task stream, answer TaskTypeExec, and assert the JSON result is returned.
}

func TestUploadArtifactToAgentAcceptsMatchingDigest(t *testing.T) {
    // Use the existing IOStream Agent simulator, upload known bytes, and assert size/SHA-256.
}
```

- [ ] **Step 2: Run focused tests and verify RED**

Run: `go test ./service/rpc ./cmd/dashboard/controller -run 'TestCallAgentForDeploy|TestUploadArtifactToAgent'`

Expected: FAIL because the deployment-safe entry points do not exist.

- [ ] **Step 3: Implement reusable operations**

Add `CallAgentForDeploy`, using the existing authenticated inflight result routing while bypassing only the MCP kill switch. Add `PurposeDeployTransfer`. Extract the upload frame writer/header verifier and stream opener into `agent_transfer.go`, parameterized by stream purpose and kill-switch policy. Keep MCP wrappers enforcing `MCPEnabled`; deployment wrappers do not.

- [ ] **Step 4: Verify protocol regression tests and commit**

Run: `go test ./service/rpc ./cmd/dashboard/controller -run 'MCP|Transfer|CallAgentForDeploy|UploadArtifact'`

Expected: PASS.

Commit: `git commit -am "refactor: share agent operations with deployments"`

### Task 3: Artifact Validation and Storage

**Files:**
- Create: `cmd/dashboard/controller/deploy_artifact.go`
- Create: `cmd/dashboard/controller/deploy_artifact_test.go`

- [ ] **Step 1: Write failing path and archive tests**

```go
func TestResolveDeployLocalSourceRejectsSiblingPrefixAndSymlinkEscape(t *testing.T) { /* root /sources must reject /sources2 and escaping symlink */ }
func TestSaveDeployUploadIgnoresClientFilenameAndRemovesOversizePartial(t *testing.T) { /* assert random path and no partial file */ }
func TestPrepareDeployDirectoryArchivesContentsWithRelativeNames(t *testing.T) { /* inspect tar headers */ }
```

- [ ] **Step 2: Run tests and verify RED**

Run: `go test ./cmd/dashboard/controller -run 'TestResolveDeployLocalSource|TestSaveDeployUpload|TestPrepareDeployDirectory'`

Expected: FAIL because artifact helpers do not exist.

- [ ] **Step 3: Implement minimal secure artifact helpers**

Use `filepath.Rel` after `EvalSymlinks` for root confinement. Stream uploads through `io.LimitReader(limit+1)`, store as `artifact` below a UUID directory, and remove the directory on error. Archive directory contents with `archive/tar` + `gzip`, reject escaping relative names and unsafe symlinks, compute SHA-256 while writing, and enforce the 100 MiB cap.

- [ ] **Step 4: Verify and commit**

Run: `go test ./cmd/dashboard/controller -run 'Deploy.*Artifact|ResolveDeploy|PrepareDeploy|SaveDeploy'`

Expected: PASS.

Commit: `git add cmd/dashboard/controller/deploy_artifact* && git commit -m "feat: prepare deployment artifacts safely"`

### Task 4: Script and Release CRUD APIs

**Files:**
- Create: `cmd/dashboard/controller/deploy_script.go`
- Create: `cmd/dashboard/controller/deploy_release.go`
- Create: `cmd/dashboard/controller/deploy_crud_test.go`
- Modify: `cmd/dashboard/controller/controller.go`
- Modify: `cmd/dashboard/controller/scope_doc.go`
- Modify: `cmd/dashboard/controller/scope_doc_consistency_test.go`

- [ ] **Step 1: Write failing CRUD, ownership, snapshot, and multipart tests**

```go
func TestCreateDeployReleaseSnapshotsSelectedScript(t *testing.T) { /* mutate script afterward and assert release snapshot unchanged */ }
func TestCreateDeployReleaseRejectsUnauthorizedServer(t *testing.T) { /* member cannot target another owner */ }
func TestCreateDeployLocalReleaseRequiresAdmin(t *testing.T) { /* member receives permission denied */ }
func TestDeleteDeployReleaseRemovesUploadAndRejectsRunning(t *testing.T) { /* filesystem + DB assertions */ }
```

- [ ] **Step 2: Run tests and verify RED**

Run: `go test ./cmd/dashboard/controller -run 'Test(Create|Delete|List)Deploy'`

Expected: FAIL because handlers and routes do not exist.

- [ ] **Step 3: Implement CRUD and authorization**

Implement user-scoped script queries, admin-aware release queries, multipart metadata parsing, server permission validation, local-source admin guard, upload transaction cleanup, immutable snapshots, target-row creation, and batch deletion. Register routes with `ScopeServerRead` for lists/details and all-of `ScopeServerWrite` + `ScopeServerExec` for mutation/run.

- [ ] **Step 4: Verify controller and scope tests and commit**

Run: `go test ./cmd/dashboard/controller -run 'Deploy|ScopeDoc'`

Expected: PASS.

Commit: `git add model cmd/dashboard/controller service/singleton && git commit -m "feat: add deployment CRUD APIs"`

### Task 5: Concurrent Release Executor

**Files:**
- Create: `cmd/dashboard/controller/deploy_executor.go`
- Create: `cmd/dashboard/controller/deploy_executor_test.go`
- Modify: `cmd/dashboard/controller/deploy_release.go`
- Modify: `cmd/dashboard/main.go`

- [ ] **Step 1: Write failing state-machine tests**

```go
func TestRunDeployReleaseStartsOnlyOnce(t *testing.T) { /* concurrent run calls: exactly one dispatch */ }
func TestDeployExecutorMixedTargetsProducesPartialFailure(t *testing.T) { /* success + command failure + offline */ }
func TestDeployExecutorTransfersBeforeExecutingScript(t *testing.T) { /* ordered fake adapter calls and env assertions */ }
func TestRecoverInterruptedDeploymentsMarksRunningFailed(t *testing.T) { /* release and targets become terminal */ }
```

- [ ] **Step 2: Run tests and verify RED**

Run: `go test ./cmd/dashboard/controller -run 'TestRunDeploy|TestDeployExecutor|TestRecoverInterrupted'`

Expected: FAIL because executor functions do not exist.

- [ ] **Step 3: Implement the executor**

Use an injected `deployAgent` interface for tests and production. Atomically update `pending -> running`, prepare the artifact once, then fan out target jobs through a semaphore of size ten. Persist every phase before its operation. Transfer files directly; transfer directory archives to randomized `/tmp` paths, call structured `/bin/mkdir`, `/bin/tar`, and `/bin/rm`, then call `/bin/sh -s` with the script in stdin and the six documented environment variables. Cap output and aggregate statuses after `WaitGroup` completion.

- [ ] **Step 4: Add startup recovery, verify, and commit**

Call `RecoverInterruptedDeployments` after DB initialization and before serving requests.

Run: `go test ./cmd/dashboard/controller ./cmd/dashboard`

Expected: PASS.

Commit: `git add cmd/dashboard && git commit -m "feat: execute deployments across servers"`

### Task 6: Frontend API and Four-Step Form

**Files:**
- Create: `admin-frontend/src/types/deploy.ts`
- Modify: `admin-frontend/src/types/index.ts`
- Create: `admin-frontend/src/api/deploy.ts`
- Create: `admin-frontend/src/components/deploy-release-form.tsx`
- Create: `admin-frontend/src/test/deploy-release-form.test.tsx`

- [ ] **Step 1: Write failing form tests**

```tsx
it("requires an upload in upload mode and at least one server", async () => { /* submit and assert messages */ })
it("switches between library and inline script without submitting stale content", async () => { /* assert FormData metadata */ })
it("summarizes the four steps before creation", async () => { /* advance and assert selected names */ })
```

- [ ] **Step 2: Run Vitest and verify RED**

Run: `npm test -- --run src/test/deploy-release-form.test.tsx`

Expected: FAIL because the form does not exist.

- [ ] **Step 3: Implement types, API, and form**

Use a discriminated Zod schema for local/upload sources and library/inline scripts. Always submit `FormData` with a JSON `metadata` blob and optional `file`. Implement four internal steps with existing Dialog, MultiSelect, Input, Textarea, and Button components.

- [ ] **Step 4: Verify and commit**

Run: `npm test -- --run src/test/deploy-release-form.test.tsx`

Expected: PASS.

Commit: `git add admin-frontend/src && git commit -m "feat: add deployment release form"`

### Task 7: Frontend Lists, Detail Polling, and Navigation

**Files:**
- Create: `admin-frontend/src/components/deploy-release-detail.tsx`
- Create: `admin-frontend/src/components/deploy-script-dialog.tsx`
- Create: `admin-frontend/src/routes/deploy.tsx`
- Create: `admin-frontend/src/test/deploy-page.test.tsx`
- Modify: `admin-frontend/src/main.tsx`
- Modify: `admin-frontend/src/components/sidebar.tsx`
- Modify: `admin-frontend/src/locales/zh-CN/translation.json`
- Modify: `admin-frontend/src/locales/en/translation.json`

- [ ] **Step 1: Write failing page and polling tests**

```tsx
it("shows release and script tabs and starts a pending release", async () => { /* mock APIs and assert run */ })
it("polls running detail every two seconds and stops at a terminal status", async () => { /* fake timers */ })
it("renders independent target phases and truncated logs", async () => { /* detail assertions */ })
```

- [ ] **Step 2: Run Vitest and verify RED**

Run: `npm test -- --run src/test/deploy-page.test.tsx`

Expected: FAIL because the page and route do not exist.

- [ ] **Step 3: Implement page, detail, script dialog, and navigation**

Use SWR for list/detail fetching, status badges for aggregate and target states, expandable target output, copy-to-form behavior, and two-second `refreshInterval` only for `running`. Add `/dashboard/deploy` to both the React router and server-side SPA fallback allowlist. Add Chinese and English labels.

- [ ] **Step 4: Verify frontend and commit**

Run: `npm test -- --run src/test/deploy-page.test.tsx src/test/deploy-release-form.test.tsx && npm run build`

Expected: tests PASS and TypeScript/Vite build succeeds.

Commit: `git add admin-frontend cmd/dashboard/controller/controller.go && git commit -m "feat: add deployment dashboard"`

### Task 8: Full Verification and Documentation Sync

**Files:**
- Modify only files required by failures found during verification.

- [ ] **Step 1: Run formatters**

Run: `gofmt -w model/deploy*.go service/rpc/*.go cmd/dashboard/controller/deploy*.go cmd/dashboard/controller/agent_transfer*.go`

Run: `npm run format -- src/api/deploy.ts src/types/deploy.ts src/components/deploy-*.tsx src/routes/deploy.tsx src/test/deploy-*.tsx`

- [ ] **Step 2: Run complete backend checks**

Run: `go test ./...`

Expected: PASS.

- [ ] **Step 3: Run complete frontend checks**

Run: `npm test && npm run build`

Expected: PASS.

- [ ] **Step 4: Inspect worktree and commit any verification-only fixes**

Run: `git status --short && git diff --check`

Expected: no unintended files and no whitespace errors.

Commit only if verification produced fixes: `git commit -am "fix: finalize service deployment verification"`
