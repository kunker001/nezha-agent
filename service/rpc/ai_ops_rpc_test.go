package rpc

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	"github.com/nezhahq/nezha/model"
	pb "github.com/nezhahq/nezha/proto"
)

func TestCallAgentForAIOpsIgnoresMCPKillSwitch(t *testing.T) {
	const target uint64 = 7401

	stream := newFakeStream()
	cleanup := installFakeServer(t, target, stream)
	defer cleanup()
	SetMCPKillSwitchObserver(func() bool { return true })
	t.Cleanup(func() { SetMCPKillSwitchObserver(nil) })

	resultPayload, err := json.Marshal(model.ExecResult{ExitCode: 0, Stdout: "ai-ok"})
	if err != nil {
		t.Fatal(err)
	}
	go func() {
		sent := <-stream.sent
		if cancelled := CancelAllMCPInflight(); cancelled != 0 {
			t.Errorf("MCP cancellation must not include AI Ops calls, got %d", cancelled)
		}
		deliverMCPResultFromReporter(&pb.TaskResult{
			Id:         sent.GetId(),
			Type:       model.TaskTypeExec,
			Successful: true,
			Data:       string(resultPayload),
		}, target)
	}()

	raw, err := CallAgentForAIOps(
		context.Background(),
		target,
		model.TaskTypeExec,
		model.ExecRequest{Cmd: "echo", Args: []string{"ai-ok"}},
		2*time.Second,
	)
	if err != nil {
		t.Fatalf("AI Ops call must remain available while MCP is disabled: %v", err)
	}
	var got model.ExecResult
	if err := json.Unmarshal(raw, &got); err != nil {
		t.Fatal(err)
	}
	if got.Stdout != "ai-ok" {
		t.Fatalf("unexpected AI Ops result: %+v", got)
	}
}
