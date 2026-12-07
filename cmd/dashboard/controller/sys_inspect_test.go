package controller

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"github.com/nezhahq/nezha/model"
	"github.com/nezhahq/nezha/pkg/sysinspect"
	"github.com/nezhahq/nezha/service/singleton"
)

func setupDiskCacheTestEnv(t *testing.T) {
	t.Helper()
	origDB := singleton.DB
	origServer := singleton.ServerShared

	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	sqlDB, err := db.DB()
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.DiskScanCache{}))

	singleton.DB = db
	singleton.ServerShared = singleton.NewEmptyServerClassForTest()
	singleton.ServerShared.InsertForTest(&model.Server{
		Common: model.Common{ID: 7, UserID: 100},
		Name:   "storage-node",
	})

	t.Cleanup(func() {
		singleton.DB = origDB
		singleton.ServerShared = origServer
		_ = sqlDB.Close()
	})
}

func TestDiskScanCacheUpsertPruningAndGet(t *testing.T) {
	setupDiskCacheTestEnv(t)

	// 1. Insert 55 distinct dir paths; cap of 50 must keep only the 50 newest.
	base := time.Now().Add(-time.Hour)
	for i := 0; i < 55; i++ {
		p := fmt.Sprintf("/data/dir_%02d", i)
		payload := sysinspect.DiskDirAnalysis{
			ServerID:   7,
			Path:       p,
			ParentPath: "/data",
			TotalBytes: int64((i + 1) * 1024),
			Entries:    []sysinspect.DiskDirEntry{{Name: "sub", Path: p + "/sub", SizeBytes: 512, Type: "dir"}},
			DurationMs: 12,
			ScannedAt:  base.Add(time.Duration(i) * time.Second).UnixMilli(),
		}
		saveDiskScanCache(7, model.DiskScanTypeDir, p, true, 0, 0, payload.TotalBytes, 1, 12, &payload, base.Add(time.Duration(i)*time.Second))
	}

	var count int64
	require.NoError(t, singleton.DB.Model(&model.DiskScanCache{}).Where("server_id = ? AND scan_type = ?", 7, model.DiskScanTypeDir).Count(&count).Error)
	require.Equal(t, int64(50), count)

	// 2. UPSERT existing path /data/dir_54 should overwrite in place (count remains 50).
	updatedDir := sysinspect.DiskDirAnalysis{
		ServerID:   7,
		Path:       "/data/dir_54",
		ParentPath: "/data",
		TotalBytes: 999999,
		Entries:    []sysinspect.DiskDirEntry{{Name: "log", Path: "/data/dir_54/log", SizeBytes: 999999, Type: "dir"}},
		DurationMs: 25,
		ScannedAt:  time.Now().UnixMilli(),
	}
	saveDiskScanCache(7, model.DiskScanTypeDir, "/data/dir_54", true, 0, 0, updatedDir.TotalBytes, 1, 25, &updatedDir, time.Now())
	require.NoError(t, singleton.DB.Model(&model.DiskScanCache{}).Where("server_id = ? AND scan_type = ?", 7, model.DiskScanTypeDir).Count(&count).Error)
	require.Equal(t, int64(50), count)

	// 3. Save a large-files scan under /var.
	largePayload := sysinspect.LargeFilesResult{
		ServerID:   7,
		Path:       "/var",
		MinSizeMB:  50,
		TotalFound: 1,
		TotalBytes: 200 * 1024 * 1024,
		Files:      []sysinspect.LargeFileEntry{{Path: "/var/log/big.log", Name: "big.log", Dir: "/var/log", Extension: ".log", SizeBytes: 200 * 1024 * 1024}},
		DurationMs: 40,
		ScannedAt:  time.Now().UnixMilli(),
	}
	saveDiskScanCache(7, model.DiskScanTypeLargeFiles, "/var", true, 50, 50, largePayload.TotalBytes, 1, 40, &largePayload, time.Now())

	// 4. Query latest cache without path -> returns updated /data/dir_54 and /var large files + 51 history entries.
	gin.SetMode(gin.TestMode)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodGet, "/api/v1/inspect/disk/7/cache", nil)
	c.Params = gin.Params{{Key: "id", Value: "7"}}
	c.Set(model.CtxKeyAuthorizedUser, &model.User{Common: model.Common{ID: 100}, Role: model.RoleMember})

	resp, err := getDiskScanCache(c)
	require.NoError(t, err)
	require.NotNil(t, resp.DirResult)
	require.True(t, resp.DirResult.FromCache)
	require.Equal(t, "/data/dir_54", resp.DirResult.Path)
	require.Equal(t, int64(999999), resp.DirResult.TotalBytes)
	require.NotNil(t, resp.LargeResult)
	require.True(t, resp.LargeResult.FromCache)
	require.Equal(t, "/var", resp.LargeResult.Path)
	require.Len(t, resp.History, 51)
	require.Greater(t, resp.TotalCacheBytes, int64(0))

	// 5. Query exact path /data/dir_10 -> returns dir_10 and nil LargeResult (none scanned for /data/dir_10).
	c2, _ := gin.CreateTestContext(httptest.NewRecorder())
	c2.Request = httptest.NewRequest(http.MethodGet, "/api/v1/inspect/disk/7/cache?path=/data/dir_10", nil)
	c2.Params = gin.Params{{Key: "id", Value: "7"}}
	c2.Set(model.CtxKeyAuthorizedUser, &model.User{Common: model.Common{ID: 100}, Role: model.RoleMember})
	resp2, err := getDiskScanCache(c2)
	require.NoError(t, err)
	require.NotNil(t, resp2.DirResult)
	require.Equal(t, "/data/dir_10", resp2.DirResult.Path)
	require.Nil(t, resp2.LargeResult)

	// 6. Non-owner member is denied.
	c3, _ := gin.CreateTestContext(httptest.NewRecorder())
	c3.Request = httptest.NewRequest(http.MethodGet, "/api/v1/inspect/disk/7/cache", nil)
	c3.Params = gin.Params{{Key: "id", Value: "7"}}
	c3.Set(model.CtxKeyAuthorizedUser, &model.User{Common: model.Common{ID: 200}, Role: model.RoleMember})
	_, err = getDiskScanCache(c3)
	require.Error(t, err)
}
