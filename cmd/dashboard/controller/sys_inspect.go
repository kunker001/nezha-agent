package controller

import (
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/nezhahq/nezha/pkg/sysinspect"
)

func parseInspectServerID(c *gin.Context) (uint64, error) {
	serverID, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil || serverID == 0 {
		return 0, errors.New("invalid server id")
	}
	return serverID, nil
}

func parseBoolQuery(c *gin.Context, key string, def bool) bool {
	val := strings.TrimSpace(strings.ToLower(c.Query(key)))
	if val == "" {
		return def
	}
	return val == "1" || val == "true" || val == "yes"
}

func getDiskOverview(c *gin.Context) (*sysinspect.DiskOverview, error) {
	serverID, err := parseInspectServerID(c)
	if err != nil {
		return nil, err
	}
	server, err := requireCaptureServerAccess(c, serverID)
	if err != nil {
		return nil, err
	}
	res, err := execCaptureCommand(c.Request.Context(), server.ID, sysinspect.DiskOverviewScript, 20)
	if err != nil {
		return nil, fmt.Errorf("failed to inspect disk overview: %w", err)
	}
	overview := sysinspect.ParseDiskOverview(res.Stdout, server.ID, server.Name)
	return &overview, nil
}

func analyzeDiskDir(c *gin.Context) (*sysinspect.DiskDirAnalysis, error) {
	serverID, err := parseInspectServerID(c)
	if err != nil {
		return nil, err
	}
	cleanPath, err := sysinspect.SanitizeRemotePath(c.Query("path"))
	if err != nil {
		return nil, err
	}
	oneFS := parseBoolQuery(c, "oneFileSystem", true)

	server, err := requireCaptureServerAccess(c, serverID)
	if err != nil {
		return nil, err
	}

	start := time.Now()
	script := sysinspect.BuildDiskDirScript(cleanPath, oneFS)
	res, err := execCaptureCommand(c.Request.Context(), server.ID, script, 40)
	if err != nil {
		return nil, fmt.Errorf("failed to analyze directory %q: %w", cleanPath, err)
	}
	analysis, err := sysinspect.ParseDiskDirOutput(res.Stdout, server.ID, cleanPath, time.Since(start).Milliseconds())
	if err != nil {
		return nil, err
	}
	return &analysis, nil
}

func scanDiskLargeFiles(c *gin.Context) (*sysinspect.LargeFilesResult, error) {
	serverID, err := parseInspectServerID(c)
	if err != nil {
		return nil, err
	}
	cleanPath, err := sysinspect.SanitizeRemotePath(c.Query("path"))
	if err != nil {
		return nil, err
	}
	minSizeMB := 50
	if rawMin := strings.TrimSpace(c.Query("minSizeMB")); rawMin != "" {
		parsed, pErr := strconv.Atoi(rawMin)
		if pErr != nil || parsed < 0 || parsed > 1048576 {
			return nil, errors.New("minSizeMB must be between 0 and 1048576")
		}
		minSizeMB = parsed
	}
	limit := 50
	if rawLimit := strings.TrimSpace(c.Query("limit")); rawLimit != "" {
		parsed, pErr := strconv.Atoi(rawLimit)
		if pErr != nil || parsed < 1 || parsed > 200 {
			return nil, errors.New("limit must be between 1 and 200")
		}
		limit = parsed
	}
	oneFS := parseBoolQuery(c, "oneFileSystem", true)

	server, err := requireCaptureServerAccess(c, serverID)
	if err != nil {
		return nil, err
	}

	start := time.Now()
	script := sysinspect.BuildLargeFilesScript(cleanPath, minSizeMB, limit, oneFS)
	res, err := execCaptureCommand(c.Request.Context(), server.ID, script, 45)
	if err != nil {
		return nil, fmt.Errorf("failed to scan large files in %q: %w", cleanPath, err)
	}
	result, err := sysinspect.ParseLargeFilesOutput(res.Stdout, server.ID, cleanPath, minSizeMB, time.Since(start).Milliseconds())
	if err != nil {
		return nil, err
	}
	return &result, nil
}

func getResourceSnapshot(c *gin.Context) (*sysinspect.ResourceSnapshot, error) {
	serverID, err := parseInspectServerID(c)
	if err != nil {
		return nil, err
	}
	topN := 30
	if rawTop := strings.TrimSpace(c.Query("topN")); rawTop != "" {
		if parsed, pErr := strconv.Atoi(rawTop); pErr == nil {
			topN = parsed
		}
	}
	sampleMs := 350
	if rawSample := strings.TrimSpace(c.Query("sampleMs")); rawSample != "" {
		if parsed, pErr := strconv.Atoi(rawSample); pErr == nil {
			sampleMs = parsed
		}
	}

	server, err := requireCaptureServerAccess(c, serverID)
	if err != nil {
		return nil, err
	}

	script := sysinspect.BuildResourceInspectScript(topN, sampleMs)
	res, err := execCaptureCommand(c.Request.Context(), server.ID, script, 20)
	if err != nil {
		return nil, fmt.Errorf("failed to inspect CPU/memory usage: %w", err)
	}
	snap := sysinspect.ParseResourceSnapshot(res.Stdout, server.ID, server.Name)
	return &snap, nil
}
