package controller

import (
	"context"
	"errors"
	"fmt"
	"path"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/hashicorp/go-uuid"
	"github.com/nezhahq/nezha/model"
	"github.com/nezhahq/nezha/service/singleton"
	"gorm.io/gorm"
)

const deployOutputLimit = 1 << 20

var deployAgentShared deployAgent = productionDeployAgent{}

func runDeployRelease(c *gin.Context) (any, error) {
	id, err := parseDeployReleaseID(c)
	if err != nil {
		return nil, err
	}
	var release model.DeployRelease
	if err := singleton.DB.First(&release, id).Error; err != nil {
		return nil, newGormError("%v", err)
	}
	if !release.HasPermission(c) {
		return nil, singleton.Localizer.ErrorT("permission denied")
	}
	if _, err := resolveDeployServers(c, release.ServerIDs); err != nil {
		return nil, err
	}
	now := time.Now()
	result := singleton.DB.Model(&model.DeployRelease{}).
		Where("id = ? AND status = ?", id, model.DeployStatusPending).
		Updates(map[string]any{"status": model.DeployStatusRunning, "started_at": &now, "error": "", "run_by_user_id": getUid(c)})
	if result.Error != nil {
		return nil, newGormError("%v", result.Error)
	}
	if result.RowsAffected != 1 {
		return nil, errors.New("release is not pending")
	}
	go executeDeployRelease(id)
	return nil, nil
}

func parseDeployReleaseID(c *gin.Context) (uint64, error) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil || id == 0 {
		return 0, errors.New("invalid release id")
	}
	return id, nil
}

func executeDeployRelease(releaseID uint64) {
	var release model.DeployRelease
	if err := singleton.DB.Preload("Targets").First(&release, releaseID).Error; err != nil {
		finished := time.Now()
		_ = singleton.DB.Model(&model.DeployRelease{}).Where("id = ? AND status = ?", releaseID, model.DeployStatusRunning).
			Updates(map[string]any{"status": model.DeployStatusFailed, "finished_at": &finished, "error": "failed to load deployment targets: " + err.Error()}).Error
		return
	}
	if release.SourceType == model.DeploySourceLocal {
		resolved, info, err := resolveDeployLocalSource(singleton.Conf.DeployLocalRoot, release.SourcePath)
		if err != nil {
			failEntireDeployRelease(&release, err)
			return
		}
		release.SourcePath, release.SourceIsDir = resolved, info.IsDir()
	}
	artifact, err := prepareDeployArtifact(&release)
	if err != nil {
		failEntireDeployRelease(&release, err)
		return
	}
	defer artifact.Cleanup()

	sem := make(chan struct{}, 10)
	var wg sync.WaitGroup
	for i := range release.Targets {
		targetID := release.Targets[i].ID
		wg.Add(1)
		go func() {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()
			executeDeployTarget(context.Background(), &release, targetID, artifact, deployAgentShared)
		}()
	}
	wg.Wait()
	aggregateDeployRelease(release.ID)
}

func executeDeployTarget(ctx context.Context, release *model.DeployRelease, targetID uint64, artifact *preparedDeployArtifact, agent deployAgent) {
	var target model.DeployReleaseTarget
	if err := singleton.DB.First(&target, targetID).Error; err != nil {
		return
	}
	now := time.Now()
	_ = singleton.DB.Model(&target).Updates(map[string]any{"status": model.DeployTargetRunning, "phase": model.DeployPhasePreparing, "started_at": &now, "error": ""}).Error

	if _, err := revalidateDeployTarget(release, target.ServerID); err != nil {
		finishDeployTargetFailure(&target, err)
		return
	}

	remoteArtifact := release.TargetPath
	if artifact.IsDir {
		randomID, err := uuid.GenerateUUID()
		if err != nil {
			finishDeployTargetFailure(&target, err)
			return
		}
		remoteArtifact = "/tmp/nezha-deploy-" + randomID + ".tar.gz"
	}
	setDeployTargetPhase(&target, model.DeployPhaseTransferring)
	transferCtx, cancelTransfer := context.WithTimeout(ctx, 15*time.Minute)
	writeResult, err := agent.Upload(transferCtx, target.ServerID, remoteArtifact, artifact, func(transferred int64) {
		_ = singleton.DB.Model(&target).Update("bytes_transferred", transferred).Error
	})
	cancelTransfer()
	if err != nil {
		finishDeployTargetFailure(&target, err)
		return
	}
	setDeployTargetPhase(&target, model.DeployPhaseVerifying)
	if writeResult.Size != artifact.Size || writeResult.SHA256 != artifact.SHA256 {
		finishDeployTargetFailure(&target, errors.New("artifact checksum mismatch"))
		return
	}
	_ = singleton.DB.Model(&target).Updates(map[string]any{"bytes_transferred": writeResult.Size, "artifact_sha256": writeResult.SHA256}).Error
	if artifact.IsDir {
		defer func() {
			if _, err := revalidateDeployTarget(release, target.ServerID); err == nil {
				_, _ = agent.Exec(context.Background(), target.ServerID, model.ExecRequest{Cmd: "/bin/rm", Args: []string{"-f", remoteArtifact}, TimeoutSeconds: 30})
			}
		}()
	}

	if artifact.IsDir {
		setDeployTargetPhase(&target, model.DeployPhaseExtracting)
		if _, err := revalidateDeployTarget(release, target.ServerID); err != nil {
			finishDeployTargetFailure(&target, err)
			return
		}
		if err := runDeployHelperCommand(ctx, agent, target.ServerID, release.TimeoutSeconds, "/bin/mkdir", []string{"-p", release.TargetPath}); err != nil {
			finishDeployTargetFailure(&target, err)
			return
		}
		if _, err := revalidateDeployTarget(release, target.ServerID); err != nil {
			finishDeployTargetFailure(&target, err)
			return
		}
		if err := runDeployHelperCommand(ctx, agent, target.ServerID, release.TimeoutSeconds, "/bin/tar", []string{"-xzf", remoteArtifact, "-C", release.TargetPath}); err != nil {
			finishDeployTargetFailure(&target, err)
			return
		}
	}

	setDeployTargetPhase(&target, model.DeployPhaseExecuting)
	if _, err := revalidateDeployTarget(release, target.ServerID); err != nil {
		finishDeployTargetFailure(&target, err)
		return
	}
	cwd := release.TargetPath
	if !artifact.IsDir {
		cwd = path.Dir(release.TargetPath)
	}
	scriptContent, err := composeDeployScript(release.ScriptContent, target.ScriptContent, target.ScriptMode)
	if err != nil {
		finishDeployTargetFailure(&target, err)
		return
	}
	result, err := agent.Exec(ctx, target.ServerID, model.ExecRequest{
		Cmd: "/bin/sh", Args: []string{"-s"}, Cwd: cwd, Stdin: scriptContent,
		TimeoutSeconds: release.TimeoutSeconds, MaxOutputBytes: deployOutputLimit,
		Env: map[string]string{
			"NEZHA_RELEASE_ID": fmt.Sprint(release.ID), "NEZHA_RELEASE_NAME": release.Name,
			"NEZHA_TEMPLATE_ID": fmt.Sprint(release.TemplateID), "NEZHA_TEMPLATE_NAME": release.TemplateName,
			"NEZHA_SERVER_ID": fmt.Sprint(target.ServerID), "NEZHA_SERVER_NAME": target.ServerName,
			"NEZHA_SOURCE_NAME": release.SourceName, "NEZHA_TARGET_PATH": release.TargetPath,
			"NEZHA_COMMON_SCRIPT_NAME": release.ScriptName, "NEZHA_SERVER_SCRIPT_NAME": target.ScriptName,
			"NEZHA_SERVER_SCRIPT_MODE": target.ScriptMode,
		},
	})
	if err != nil {
		finishDeployTargetFailure(&target, err)
		return
	}
	stdout, stdoutTruncated := capDeployOutput(result.Stdout)
	stderr, stderrTruncated := capDeployOutput(result.Stderr)
	exitCode := result.ExitCode
	updates := map[string]any{
		"exit_code": &exitCode, "stdout": stdout, "stderr": stderr,
		"duration_ms":      result.DurationMs,
		"stdout_truncated": stdoutTruncated || result.StdoutTruncated,
		"stderr_truncated": stderrTruncated || result.StderrTruncated,
	}
	_ = singleton.DB.Model(&target).Updates(updates).Error
	if result.ExitCode != 0 || result.TimedOut {
		message := fmt.Sprintf("script exited with code %d", result.ExitCode)
		if result.TimedOut {
			message = "script timed out"
		}
		finishDeployTargetFailure(&target, errors.New(message))
		return
	}
	finished := time.Now()
	_ = singleton.DB.Model(&target).Updates(map[string]any{"status": model.DeployTargetSucceeded, "phase": model.DeployPhaseFinished, "finished_at": &finished, "error": ""}).Error
}

func composeDeployScript(commonScript, serverScript, mode string) (string, error) {
	commonEmpty := strings.TrimSpace(commonScript) == ""
	serverEmpty := strings.TrimSpace(serverScript) == ""
	if mode == "" {
		if !serverEmpty {
			mode = model.DeployScriptModeReplace
		} else {
			mode = model.DeployScriptModeCommon
		}
	}
	switch mode {
	case model.DeployScriptModeCommon:
		if commonEmpty {
			return "", errors.New("common deployment script is empty")
		}
		return commonScript, nil
	case model.DeployScriptModePrepend:
		if commonEmpty || serverEmpty {
			return "", errors.New("prepend mode requires both common and server scripts")
		}
		return serverScript + "\n\n" + commonScript, nil
	case model.DeployScriptModeAppend:
		if commonEmpty || serverEmpty {
			return "", errors.New("append mode requires both common and server scripts")
		}
		return commonScript + "\n\n" + serverScript, nil
	case model.DeployScriptModeReplace:
		if serverEmpty {
			return "", errors.New("replacement deployment script is empty")
		}
		return serverScript, nil
	default:
		return "", errors.New("invalid server script mode")
	}
}

func authorizeDeployTarget(release *model.DeployRelease, server *model.Server) error {
	if release.RunByUserID == 0 || server == nil {
		return errors.New("deployment authorization context is unavailable")
	}
	var user model.User
	if err := singleton.DB.First(&user, release.RunByUserID).Error; err != nil {
		return errors.New("deployment operator no longer exists")
	}
	if user.Role.IsAdmin() {
		return nil
	}
	if server.GetUserID() != release.RunByUserID {
		return errors.New("server ownership changed after deployment was started")
	}
	return nil
}

func revalidateDeployTarget(release *model.DeployRelease, serverID uint64) (*model.Server, error) {
	server, _ := singleton.ServerShared.Get(serverID)
	if server == nil || server.GetTaskStream() == nil {
		return nil, errors.New("server offline")
	}
	if err := authorizeDeployTarget(release, server); err != nil {
		return nil, err
	}
	if err := requireAgentSupportsDeploy(server); err != nil {
		return nil, err
	}
	return server, nil
}

func runDeployHelperCommand(ctx context.Context, agent deployAgent, serverID uint64, timeout uint32, cmd string, args []string) error {
	result, err := agent.Exec(ctx, serverID, model.ExecRequest{Cmd: cmd, Args: args, TimeoutSeconds: timeout, MaxOutputBytes: deployOutputLimit})
	if err != nil {
		return err
	}
	if result.ExitCode != 0 || result.TimedOut {
		return fmt.Errorf("%s failed with exit code %d: %s", cmd, result.ExitCode, strings.TrimSpace(result.Stderr))
	}
	return nil
}

func setDeployTargetPhase(target *model.DeployReleaseTarget, phase string) {
	target.Phase = phase
	_ = singleton.DB.Model(target).Update("phase", phase).Error
}

func finishDeployTargetFailure(target *model.DeployReleaseTarget, err error) {
	finished := time.Now()
	_ = singleton.DB.Model(target).Updates(map[string]any{"status": model.DeployTargetFailed, "phase": model.DeployPhaseFinished, "finished_at": &finished, "error": err.Error()}).Error
}

func capDeployOutput(value string) (string, bool) {
	if len(value) <= deployOutputLimit {
		return value, false
	}
	return value[:deployOutputLimit], true
}

func failEntireDeployRelease(release *model.DeployRelease, err error) {
	finished := time.Now()
	_ = singleton.DB.Model(&model.DeployReleaseTarget{}).Where("release_id = ? AND status = ?", release.ID, model.DeployTargetPending).
		Updates(map[string]any{"status": model.DeployTargetFailed, "phase": model.DeployPhaseFinished, "finished_at": &finished, "error": err.Error()}).Error
	_ = singleton.DB.Model(release).Updates(map[string]any{"status": model.DeployStatusFailed, "finished_at": &finished, "error": err.Error()}).Error
}

func aggregateDeployRelease(releaseID uint64) {
	finished := time.Now()
	_ = singleton.DB.Model(&model.DeployReleaseTarget{}).
		Where("release_id = ? AND status IN ?", releaseID, []string{model.DeployTargetPending, model.DeployTargetRunning}).
		Updates(map[string]any{"status": model.DeployTargetFailed, "phase": model.DeployPhaseFinished, "finished_at": &finished, "error": "deployment target did not reach a terminal state"}).Error
	var succeeded, failed int64
	_ = singleton.DB.Model(&model.DeployReleaseTarget{}).Where("release_id = ? AND status = ?", releaseID, model.DeployTargetSucceeded).Count(&succeeded).Error
	_ = singleton.DB.Model(&model.DeployReleaseTarget{}).Where("release_id = ? AND status = ?", releaseID, model.DeployTargetFailed).Count(&failed).Error
	status := model.DeployStatusFailed
	if succeeded > 0 && failed == 0 {
		status = model.DeployStatusSucceeded
	} else if succeeded > 0 {
		status = model.DeployStatusPartiallyFailed
	}
	_ = singleton.DB.Model(&model.DeployRelease{}).Where("id = ?", releaseID).Updates(map[string]any{"status": status, "finished_at": &finished}).Error
}

func RecoverInterruptedDeployments() error {
	return singleton.DB.Transaction(func(tx *gorm.DB) error {
		finished := time.Now()
		message := "dashboard restarted while deployment was running"
		runningReleases := tx.Model(&model.DeployRelease{}).Select("id").Where("status = ?", model.DeployStatusRunning)
		if err := tx.Model(&model.DeployReleaseTarget{}).
			Where("release_id IN (?) AND status IN ?", runningReleases, []string{model.DeployTargetPending, model.DeployTargetRunning}).
			Updates(map[string]any{"status": model.DeployTargetFailed, "phase": model.DeployPhaseFinished, "finished_at": &finished, "error": message}).Error; err != nil {
			return err
		}
		return tx.Model(&model.DeployRelease{}).Where("status = ?", model.DeployStatusRunning).
			Updates(map[string]any{"status": model.DeployStatusFailed, "finished_at": &finished, "error": message}).Error
	})
}
