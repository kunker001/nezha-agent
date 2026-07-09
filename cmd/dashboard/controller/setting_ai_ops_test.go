package controller

import (
	"encoding/json"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/nezhahq/nezha/model"
)

func TestSettingForm_OmittedEnableAIOpsLeavesConfigUnchanged(t *testing.T) {
	var sf model.SettingForm
	require.NoError(t, json.Unmarshal([]byte(`{"site_name":"nezha"}`), &sf))
	require.Nil(t, sf.EnableAIOps)
	require.True(t, resolveSettingEnableAIOps(nil, true))
	require.False(t, resolveSettingEnableAIOps(nil, false))
}

func TestSettingForm_ExplicitEnableAIOpsDecodes(t *testing.T) {
	var sf model.SettingForm
	require.NoError(t, json.Unmarshal([]byte(`{"enable_ai_ops":true}`), &sf))
	require.NotNil(t, sf.EnableAIOps)
	require.True(t, resolveSettingEnableAIOps(sf.EnableAIOps, false))

	require.NoError(t, json.Unmarshal([]byte(`{"enable_ai_ops":false}`), &sf))
	require.NotNil(t, sf.EnableAIOps)
	require.False(t, resolveSettingEnableAIOps(sf.EnableAIOps, true))
}
