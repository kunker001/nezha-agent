package controller

import (
	"encoding/json"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"

	"github.com/nezhahq/nezha/model"
	"github.com/nezhahq/nezha/service/singleton"
)

func setupAIToolTest(t *testing.T) (*gin.Context, func()) {
	t.Helper()
	originalServer := singleton.ServerShared
	sc := singleton.NewEmptyServerClassForTest()
	srv := &model.Server{
		Name: "alpha",
		Host: &model.Host{Platform: "linux", Arch: "amd64", Version: MCPMinAgentVersion},
	}
	srv.ID = 7
	srv.SetUserID(100)
	sc.InsertForTest(srv)
	singleton.ServerShared = sc

	gin.SetMode(gin.TestMode)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest("POST", "/api/v1/ai/chat", nil)
	c.Set(model.CtxKeyAuthorizedUser, &model.User{Common: model.Common{ID: 100}, Role: model.RoleMember})

	return c, func() {
		singleton.ServerShared = originalServer
	}
}

func TestAIToolServerListRespectsUserPermissionAndAllowedServers(t *testing.T) {
	ctx, cleanup := setupAIToolTest(t)
	defer cleanup()

	allowed := newAIServerAllowList([]uint64{7})
	result, err := runAITool(ctx, allowed, "server.list", json.RawMessage(`{}`))

	require.NoError(t, err)
	b, _ := json.Marshal(result)
	require.Contains(t, string(b), `"id":7`)
}

func TestAIToolServerGetRejectsDisallowedServer(t *testing.T) {
	ctx, cleanup := setupAIToolTest(t)
	defer cleanup()

	allowed := newAIServerAllowList([]uint64{99})
	_, err := runAITool(ctx, allowed, "server.get", json.RawMessage(`{"server_id":7}`))

	require.Error(t, err)
	require.Contains(t, err.Error(), "permission denied")
}

func TestAIToolServerExecRejectsOutOfRangeTimeoutBeforeRPC(t *testing.T) {
	ctx, cleanup := setupAIToolTest(t)
	defer cleanup()

	allowed := newAIServerAllowList([]uint64{7})
	_, err := runAITool(ctx, allowed, "server.exec", json.RawMessage(`{"server_id":7,"cmd":"echo","timeout_seconds":301}`))

	require.Error(t, err)
	require.Contains(t, err.Error(), "timeout_seconds")
}

func TestAIToolServerExecRejectsDisallowedServerBeforeRPC(t *testing.T) {
	ctx, cleanup := setupAIToolTest(t)
	defer cleanup()

	allowed := newAIServerAllowList([]uint64{99})
	_, err := runAITool(ctx, allowed, "server.exec", json.RawMessage(`{"server_id":7,"cmd":"echo"}`))

	require.Error(t, err)
	require.Contains(t, err.Error(), "permission denied")
}

func TestAIToolUnknownToolFailsClosed(t *testing.T) {
	ctx, cleanup := setupAIToolTest(t)
	defer cleanup()

	_, err := runAITool(ctx, newAIServerAllowList(nil), "system.wipe", json.RawMessage(`{}`))

	require.Error(t, err)
	require.Contains(t, err.Error(), "unknown ai tool")
}

func TestAIToolFsDeleteRejectsRootPathBeforeRPC(t *testing.T) {
	ctx, cleanup := setupAIToolTest(t)
	defer cleanup()

	_, err := runAITool(ctx, newAIServerAllowList([]uint64{7}), "fs_delete", json.RawMessage(`{"server_id":7,"path":"/","recursive":true}`))

	require.Error(t, err)
	require.Contains(t, err.Error(), "AI safety policy")
}
