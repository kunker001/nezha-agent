package controller

import (
	"bytes"
	"context"
	"encoding/hex"
	"errors"
	"io"
	"os"
	"strings"
	"time"

	"github.com/goccy/go-json"
	"github.com/nezhahq/nezha/model"
	"github.com/nezhahq/nezha/service/rpc"
	"github.com/nezhahq/nezha/service/singleton"
)

type deployAgent interface {
	Upload(context.Context, uint64, string, *preparedDeployArtifact, func(int64)) (*model.FsWriteResult, error)
	Exec(context.Context, uint64, model.ExecRequest) (*model.ExecResult, error)
}

type productionDeployAgent struct{}

func (productionDeployAgent) Upload(ctx context.Context, serverID uint64, target string, artifact *preparedDeployArtifact, progress func(int64)) (*model.FsWriteResult, error) {
	server, _ := singleton.ServerShared.Get(serverID)
	if server == nil || server.GetTaskStream() == nil {
		return nil, errors.New("server offline")
	}
	if err := requireAgentSupportsDeploy(server); err != nil {
		return nil, err
	}
	stream, cleanup, err := openAgentFsTransferStream(ctx, serverID, &model.FsTransferRequest{
		Op: model.MCPFsTransferOpUpload, Path: target, Size: artifact.Size,
		ExpectedSHA256: artifact.SHA256, CreateDirs: true,
	}, rpc.PurposeDeployTransfer, false)
	if err != nil {
		return nil, err
	}
	defer cleanup()
	ready, err := readXferFixedHeader(stream)
	if err != nil {
		return nil, err
	}
	if ready.IsErr() {
		return nil, errors.New(ready.ErrMsg)
	}
	if !bytes.Equal(ready.Magic, model.MCPFsXferMagicUploadHdr) || ready.Size != artifact.Size {
		return nil, errors.New("agent returned invalid upload ready frame")
	}
	f, err := os.Open(artifact.Path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	if artifact.FileInfo != nil {
		opened, statErr := f.Stat()
		if statErr != nil {
			return nil, statErr
		}
		if !os.SameFile(artifact.FileInfo, opened) {
			return nil, errors.New("deployment artifact changed before transfer")
		}
	}
	reader := &deployProgressReader{Reader: f, Total: artifact.Size, Notify: progress}
	if _, err := io.CopyN(stream, reader, artifact.Size); err != nil {
		return nil, err
	}
	final, err := readXferFixedHeader(stream)
	if err != nil {
		return nil, err
	}
	if final.IsErr() {
		return nil, errors.New(final.ErrMsg)
	}
	gotSHA := hex.EncodeToString(final.SHA256)
	if !bytes.Equal(final.Magic, model.MCPFsXferMagicOK) || final.Size != artifact.Size || gotSHA != artifact.SHA256 {
		return nil, errors.New("agent upload verification failed")
	}
	return &model.FsWriteResult{Size: final.Size, SHA256: gotSHA}, nil
}

func requireAgentSupportsDeploy(server *model.Server) error {
	if server == nil || server.Host == nil || server.Host.Version == "" {
		return errors.New("agent capability is unknown; version v2.1.0 or newer is required")
	}
	if compareSemver(server.Host.Version, MCPMinAgentVersion) < 0 {
		return errors.New("agent v2.1.0 or newer is required for deployment")
	}
	if !isLinuxAgentPlatform(server.Host.Platform) {
		return errors.New("service deployment currently supports Linux agents only")
	}
	return nil
}

func isLinuxAgentPlatform(platform string) bool {
	platform = strings.ToLower(strings.TrimSpace(platform))
	if platform == "" {
		return false
	}
	linuxMarkers := []string{
		"linux", "ubuntu", "debian", "raspbian", "centos", "fedora", "rhel", "red hat",
		"rocky", "alma", "alpine", "arch", "manjaro", "gentoo", "suse", "nixos", "kali",
		"oracle", "amzn", "amazon", "void", "deepin", "uos", "anolis", "opencloudos",
		"tencentos", "openeuler",
	}
	for _, marker := range linuxMarkers {
		if strings.Contains(platform, marker) {
			return true
		}
	}
	return false
}

type deployProgressReader struct {
	io.Reader
	Total       int64
	Transferred int64
	LastNotify  int64
	Notify      func(int64)
}

func (r *deployProgressReader) Read(p []byte) (int, error) {
	n, err := r.Reader.Read(p)
	r.Transferred += int64(n)
	if r.Notify != nil && (r.Transferred-r.LastNotify >= 1<<20 || r.Transferred == r.Total) {
		r.LastNotify = r.Transferred
		r.Notify(r.Transferred)
	}
	return n, err
}

func (productionDeployAgent) Exec(ctx context.Context, serverID uint64, req model.ExecRequest) (*model.ExecResult, error) {
	timeout := time.Duration(req.TimeoutSeconds+5) * time.Second
	raw, err := rpc.CallAgentForDeploy(ctx, serverID, model.TaskTypeExec, req, timeout)
	if err != nil {
		return nil, err
	}
	var result model.ExecResult
	if err := json.Unmarshal(raw, &result); err != nil {
		return nil, err
	}
	if result.Error != "" {
		return nil, errors.New(result.Error)
	}
	return &result, nil
}
