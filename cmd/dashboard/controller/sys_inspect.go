package controller

import (
	"errors"
	"fmt"
	"log"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/goccy/go-json"
	"gorm.io/gorm/clause"

	"github.com/nezhahq/nezha/model"
	"github.com/nezhahq/nezha/pkg/sysinspect"
	"github.com/nezhahq/nezha/service/singleton"
)

const diskScanCacheMaxPerType = 50

// DiskScanCacheSummary describes metadata of one persisted scan entry without its payload.
type DiskScanCacheSummary struct {
	ID            uint64 `json:"id"`
	ScanType      string `json:"scanType"`
	TargetPath    string `json:"targetPath"`
	OneFileSystem bool   `json:"oneFileSystem"`
	MinSizeMB     int    `json:"minSizeMB,omitempty"`
	LimitCount    int    `json:"limitCount,omitempty"`
	TotalBytes    int64  `json:"totalBytes"`
	ItemCount     int    `json:"itemCount"`
	DurationMs    int64  `json:"durationMs"`
	PayloadSize   int    `json:"payloadSize"`
	ScannedAt     int64  `json:"scannedAt"`
}

// DiskScanCacheResponse returns stored scan results and history metadata for a server.
type DiskScanCacheResponse struct {
	ServerID        uint64                       `json:"serverId"`
	DirResult       *sysinspect.DiskDirAnalysis  `json:"dirResult,omitempty"`
	LargeResult     *sysinspect.LargeFilesResult `json:"largeResult,omitempty"`
	History         []DiskScanCacheSummary       `json:"history"`
	TotalCacheBytes int64                        `json:"totalCacheBytes"`
}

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

func saveDiskScanCache(
	serverID uint64,
	scanType, targetPath string,
	oneFS bool,
	minSizeMB, limit int,
	totalBytes int64,
	itemCount int,
	durationMs int64,
	payload any,
	scannedAt time.Time,
) {
	if singleton.DB == nil {
		return
	}
	raw, err := json.Marshal(payload)
	if err != nil {
		log.Printf("NEZHA>> saveDiskScanCache marshal failed: %v", err)
		return
	}

	row := model.DiskScanCache{
		ServerID:      serverID,
		ScanType:      scanType,
		TargetPath:    targetPath,
		OneFileSystem: oneFS,
		MinSizeMB:     minSizeMB,
		LimitCount:    limit,
		TotalBytes:    totalBytes,
		ItemCount:     itemCount,
		DurationMs:    durationMs,
		PayloadJSON:   string(raw),
		PayloadSize:   len(raw),
		ScannedAt:     scannedAt,
	}

	err = singleton.DB.Clauses(clause.OnConflict{
		Columns: []clause.Column{
			{Name: "server_id"},
			{Name: "scan_type"},
			{Name: "target_path"},
		},
		DoUpdates: clause.AssignmentColumns([]string{
			"one_file_system",
			"min_size_mb",
			"limit_count",
			"total_bytes",
			"item_count",
			"duration_ms",
			"payload_json",
			"payload_size",
			"scanned_at",
		}),
	}).Create(&row).Error
	if err != nil {
		log.Printf("NEZHA>> saveDiskScanCache upsert failed: %v", err)
		return
	}

	// Enforce per-(server_id, scan_type) retention cap.
	var staleIDs []uint64
	if err := singleton.DB.Model(&model.DiskScanCache{}).
		Where("server_id = ? AND scan_type = ?", serverID, scanType).
		Order("scanned_at DESC, id DESC").
		Offset(diskScanCacheMaxPerType).
		Pluck("id", &staleIDs).Error; err == nil && len(staleIDs) > 0 {
		_ = singleton.DB.Delete(&model.DiskScanCache{}, "id IN ?", staleIDs).Error
	}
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
	now := time.Now()
	analysis.ScannedAt = now.UnixMilli()
	analysis.FromCache = false
	saveDiskScanCache(
		server.ID,
		model.DiskScanTypeDir,
		cleanPath,
		oneFS,
		0,
		0,
		analysis.TotalBytes,
		len(analysis.Entries),
		analysis.DurationMs,
		&analysis,
		now,
	)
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
	now := time.Now()
	result.ScannedAt = now.UnixMilli()
	result.FromCache = false
	saveDiskScanCache(
		server.ID,
		model.DiskScanTypeLargeFiles,
		cleanPath,
		oneFS,
		minSizeMB,
		limit,
		result.TotalBytes,
		result.TotalFound,
		result.DurationMs,
		&result,
		now,
	)
	return &result, nil
}

func getDiskScanCache(c *gin.Context) (*DiskScanCacheResponse, error) {
	serverID, err := parseInspectServerID(c)
	if err != nil {
		return nil, err
	}
	server, _ := singleton.ServerShared.Get(serverID)
	if server == nil {
		return nil, captureLocalizedErr("server not found")
	}
	if !server.HasPermission(c) {
		return nil, captureLocalizedErr("permission denied")
	}

	targetPath := ""
	if rawPath := strings.TrimSpace(c.Query("path")); rawPath != "" {
		cleaned, sErr := sysinspect.SanitizeRemotePath(rawPath)
		if sErr != nil {
			return nil, sErr
		}
		targetPath = cleaned
	}

	resp := &DiskScanCacheResponse{
		ServerID: serverID,
		History:  []DiskScanCacheSummary{},
	}
	if singleton.DB == nil {
		return resp, nil
	}

	var rows []model.DiskScanCache
	if err := singleton.DB.Where("server_id = ?", serverID).
		Order("scanned_at DESC, id DESC").
		Find(&rows).Error; err != nil {
		return nil, newGormError("%v", err)
	}

	resp.History = make([]DiskScanCacheSummary, 0, len(rows))
	for _, r := range rows {
		resp.TotalCacheBytes += int64(r.PayloadSize)
		resp.History = append(resp.History, DiskScanCacheSummary{
			ID:            r.ID,
			ScanType:      r.ScanType,
			TargetPath:    r.TargetPath,
			OneFileSystem: r.OneFileSystem,
			MinSizeMB:     r.MinSizeMB,
			LimitCount:    r.LimitCount,
			TotalBytes:    r.TotalBytes,
			ItemCount:     r.ItemCount,
			DurationMs:    r.DurationMs,
			PayloadSize:   r.PayloadSize,
			ScannedAt:     r.ScannedAt.UnixMilli(),
		})

		matchPath := targetPath == "" || r.TargetPath == targetPath
		if !matchPath {
			continue
		}
		if r.ScanType == model.DiskScanTypeDir && resp.DirResult == nil {
			var dirRes sysinspect.DiskDirAnalysis
			if uErr := json.Unmarshal([]byte(r.PayloadJSON), &dirRes); uErr == nil {
				if dirRes.Entries == nil {
					dirRes.Entries = []sysinspect.DiskDirEntry{}
				}
				dirRes.FromCache = true
				if dirRes.ScannedAt == 0 {
					dirRes.ScannedAt = r.ScannedAt.UnixMilli()
				}
				resp.DirResult = &dirRes
			}
		} else if r.ScanType == model.DiskScanTypeLargeFiles && resp.LargeResult == nil {
			var largeRes sysinspect.LargeFilesResult
			if uErr := json.Unmarshal([]byte(r.PayloadJSON), &largeRes); uErr == nil {
				if largeRes.Files == nil {
					largeRes.Files = []sysinspect.LargeFileEntry{}
				}
				if largeRes.ByExtension == nil {
					largeRes.ByExtension = []sysinspect.FileExtStat{}
				}
				largeRes.FromCache = true
				if largeRes.ScannedAt == 0 {
					largeRes.ScannedAt = r.ScannedAt.UnixMilli()
				}
				resp.LargeResult = &largeRes
			}
		}
	}

	return resp, nil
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
