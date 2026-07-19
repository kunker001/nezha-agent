package controller

import (
	"testing"

	"github.com/nezhahq/nezha/model"
	"github.com/stretchr/testify/require"
)

func TestComposeDeployScript(t *testing.T) {
	tests := []struct {
		name         string
		commonScript string
		serverScript string
		mode         string
		want         string
		wantErr      string
	}{
		{name: "common only", commonScript: "echo common", mode: model.DeployScriptModeCommon, want: "echo common"},
		{name: "server setup before common", commonScript: "echo common", serverScript: "export APP_HOME=/srv/legacy", mode: model.DeployScriptModePrepend, want: "export APP_HOME=/srv/legacy\n\necho common"},
		{name: "server cleanup after common", commonScript: "echo common", serverScript: "systemctl restart app", mode: model.DeployScriptModeAppend, want: "echo common\n\nsystemctl restart app"},
		{name: "server replaces common", commonScript: "echo common", serverScript: "echo legacy", mode: model.DeployScriptModeReplace, want: "echo legacy"},
		{name: "legacy target defaults to replace", commonScript: "echo common", serverScript: "echo legacy", want: "echo legacy"},
		{name: "legacy common fallback", commonScript: "echo common", want: "echo common"},
		{name: "prepend requires common", serverScript: "echo legacy", mode: model.DeployScriptModePrepend, wantErr: "requires both common and server scripts"},
		{name: "replace requires server", commonScript: "echo common", mode: model.DeployScriptModeReplace, wantErr: "replacement deployment script is empty"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := composeDeployScript(tt.commonScript, tt.serverScript, tt.mode)
			if tt.wantErr != "" {
				require.ErrorContains(t, err, tt.wantErr)
				return
			}
			require.NoError(t, err)
			require.Equal(t, tt.want, got)
		})
	}
}
