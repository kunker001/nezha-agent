package controller

import (
	"archive/tar"
	"compress/gzip"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"mime/multipart"
	"os"
	"path/filepath"
	"strings"

	"github.com/hashicorp/go-uuid"
	"github.com/nezhahq/nezha/model"
)

type preparedDeployArtifact struct {
	Path     string
	Name     string
	IsDir    bool
	Size     int64
	SHA256   string
	FileInfo os.FileInfo
	Cleanup  func()
}

func resolveDeployLocalSource(root, requested string) (string, os.FileInfo, error) {
	if strings.TrimSpace(requested) == "" {
		return "", nil, errors.New("local path is required")
	}
	rootAbs, err := filepath.Abs(root)
	if err != nil {
		return "", nil, err
	}
	rootResolved, err := filepath.EvalSymlinks(rootAbs)
	if err != nil {
		return "", nil, fmt.Errorf("deployment local root is unavailable: %w", err)
	}
	requestedAbs := requested
	if !filepath.IsAbs(requestedAbs) {
		requestedAbs = filepath.Join(rootResolved, requestedAbs)
	}
	requestedResolved, err := filepath.EvalSymlinks(requestedAbs)
	if err != nil {
		return "", nil, err
	}
	rel, err := filepath.Rel(rootResolved, requestedResolved)
	if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) || filepath.IsAbs(rel) {
		return "", nil, errors.New("local path is outside deploy_local_root")
	}
	info, err := os.Stat(requestedResolved)
	if err != nil {
		return "", nil, err
	}
	return requestedResolved, info, nil
}

func saveDeployUpload(userID uint64, header *multipart.FileHeader) (string, string, error) {
	if header == nil {
		return "", "", errors.New("upload file is required")
	}
	if header.Size > model.MCPFsTransferMaxSize {
		return "", "", errors.New("upload exceeds 100 MiB limit")
	}
	id, err := uuid.GenerateUUID()
	if err != nil {
		return "", "", err
	}
	dir := filepath.Join("data", "deploy", "uploads", fmt.Sprint(userID), id)
	if err := os.MkdirAll(dir, 0750); err != nil {
		return "", "", err
	}
	cleanup := func() { _ = os.RemoveAll(dir) }
	in, err := header.Open()
	if err != nil {
		cleanup()
		return "", "", err
	}
	defer in.Close()
	outPath := filepath.Join(dir, "artifact")
	out, err := os.OpenFile(outPath, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		cleanup()
		return "", "", err
	}
	n, copyErr := io.Copy(out, io.LimitReader(in, model.MCPFsTransferMaxSize+1))
	closeErr := out.Close()
	if copyErr != nil || closeErr != nil || n > model.MCPFsTransferMaxSize {
		cleanup()
		if copyErr != nil {
			return "", "", copyErr
		}
		if closeErr != nil {
			return "", "", closeErr
		}
		return "", "", errors.New("upload exceeds 100 MiB limit")
	}
	name := filepath.Base(strings.ReplaceAll(header.Filename, "\\", "/"))
	if name == "." || name == "" {
		name = "artifact"
	}
	return outPath, name, nil
}

func prepareDeployArtifact(release *model.DeployRelease) (*preparedDeployArtifact, error) {
	info, err := os.Stat(release.SourcePath)
	if err != nil {
		return nil, err
	}
	if info.IsDir() {
		return archiveDeployDirectory(release.SourcePath, release.SourceName)
	}
	if !info.Mode().IsRegular() {
		return nil, errors.New("deployment source must be a regular file or directory")
	}
	size, digest, err := hashDeployFile(release.SourcePath, info)
	if err != nil {
		return nil, err
	}
	if size > model.MCPFsTransferMaxSize {
		return nil, errors.New("deployment artifact exceeds 100 MiB limit")
	}
	return &preparedDeployArtifact{Path: release.SourcePath, Name: release.SourceName, Size: size, SHA256: digest, FileInfo: info, Cleanup: func() {}}, nil
}

func hashDeployFile(path string, expected os.FileInfo) (int64, string, error) {
	f, err := os.Open(path)
	if err != nil {
		return 0, "", err
	}
	defer f.Close()
	opened, err := f.Stat()
	if err != nil {
		return 0, "", err
	}
	if !os.SameFile(expected, opened) {
		return 0, "", errors.New("deployment source changed while it was being prepared")
	}
	h := sha256.New()
	n, err := io.Copy(h, io.LimitReader(f, model.MCPFsTransferMaxSize+1))
	return n, hex.EncodeToString(h.Sum(nil)), err
}

func archiveDeployDirectory(source, name string) (*preparedDeployArtifact, error) {
	tmpDir := filepath.Join("data", "deploy", "tmp")
	if err := os.MkdirAll(tmpDir, 0750); err != nil {
		return nil, err
	}
	f, err := os.CreateTemp(tmpDir, "release-*.tar.gz")
	if err != nil {
		return nil, err
	}
	path := f.Name()
	cleanup := func() { _ = os.Remove(path) }
	h := sha256.New()
	limited := &deployLimitWriter{W: io.MultiWriter(f, h), Remaining: model.MCPFsTransferMaxSize}
	gz := gzip.NewWriter(limited)
	tw := tar.NewWriter(gz)
	walkErr := filepath.Walk(source, func(path string, info os.FileInfo, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if path == source {
			return nil
		}
		if info.Mode()&os.ModeSymlink != 0 {
			return fmt.Errorf("directory source contains unsupported symlink: %s", path)
		}
		rel, err := filepath.Rel(source, path)
		if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
			return errors.New("directory entry escapes source root")
		}
		header, err := tar.FileInfoHeader(info, "")
		if err != nil {
			return err
		}
		header.Name = filepath.ToSlash(rel)
		if info.IsDir() {
			header.Name += "/"
		}
		if err := tw.WriteHeader(header); err != nil {
			return err
		}
		if !info.Mode().IsRegular() {
			return nil
		}
		in, err := os.Open(path)
		if err != nil {
			return err
		}
		openedInfo, statErr := in.Stat()
		if statErr != nil || !os.SameFile(info, openedInfo) {
			_ = in.Close()
			if statErr != nil {
				return statErr
			}
			return fmt.Errorf("directory entry changed while preparing deployment: %s", path)
		}
		_, copyErr := io.Copy(tw, in)
		closeErr := in.Close()
		if copyErr != nil {
			return copyErr
		}
		return closeErr
	})
	closeTarErr := tw.Close()
	closeGzipErr := gz.Close()
	closeFileErr := f.Close()
	if walkErr != nil || closeTarErr != nil || closeGzipErr != nil || closeFileErr != nil {
		cleanup()
		for _, e := range []error{walkErr, closeTarErr, closeGzipErr, closeFileErr} {
			if e != nil {
				return nil, e
			}
		}
	}
	return &preparedDeployArtifact{Path: path, Name: name, IsDir: true, Size: limited.Written, SHA256: hex.EncodeToString(h.Sum(nil)), Cleanup: cleanup}, nil
}

type deployLimitWriter struct {
	W         io.Writer
	Remaining int64
	Written   int64
}

func (w *deployLimitWriter) Write(p []byte) (int, error) {
	if int64(len(p)) > w.Remaining {
		return 0, errors.New("deployment artifact exceeds 100 MiB limit")
	}
	n, err := w.W.Write(p)
	w.Remaining -= int64(n)
	w.Written += int64(n)
	return n, err
}
