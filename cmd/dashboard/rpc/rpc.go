package rpc

import (
	"errors"
	"net"
	"net/http"
	"time"

	"github.com/goccy/go-json"
	"github.com/hashicorp/go-uuid"
	"google.golang.org/grpc"

	"github.com/nezhahq/nezha/model"
	"github.com/nezhahq/nezha/proto"
	rpcService "github.com/nezhahq/nezha/service/rpc"
	"github.com/nezhahq/nezha/service/singleton"
)

func SetReceiptGateListener(listener net.Listener) {
	rpcService.SetReceiptGateListener(listener)
}

func CloseReceiptGate() {
	rpcService.CloseReceiptGate()
}

// SetMCPKillSwitchObserver re-exports the service/rpc hook so cmd/dashboard
// can wire singleton.Conf.EnableMCP without importing the inner rpc package
// (cmd/dashboard already imports cmd/dashboard/rpc for ServeRPC).
func SetMCPKillSwitchObserver(fn func() bool) {
	rpcService.SetMCPKillSwitchObserver(fn)
}

func ServeRPC() http.Handler {
	// Streaming RPCs (RequestTask, IOStream) need the same real-IP + WAF
	// gate as unary calls; without the stream interceptors authHandler.check
	// sees an empty real IP, so brute-force BlockIP counters never key on a
	// source and the WAF block table is bypassed at the stream entrypoint.
	server := grpc.NewServer(
		grpc.ChainUnaryInterceptor(getRealIp, waf),
		grpc.ChainStreamInterceptor(getRealIpStream, wafStream),
	)
	rpcService.NezhaHandlerSingleton = rpcService.NewNezhaHandler()
	// Install the IOStream revocation hook so ServerTransferShared can tear
	// down terminal/FM/NAT sessions held by the previous owner on every
	// ownership rotation (Register/revertTransition/OnServersDeleted).
	singleton.ServerTransferStreamRevocationHook = rpcService.NezhaHandlerSingleton.RevokeStreamsForServer
	singleton.PortForwardTunnelHook = func(serverID uint64, targetHost string, conn net.Conn) error {
		streamId, err := uuid.GenerateUUID()
		if err != nil {
			return err
		}
		if err := rpcService.NezhaHandlerSingleton.CreateStream(streamId, 0, serverID); err != nil {
			return err
		}
		defer rpcService.NezhaHandlerSingleton.CloseStream(streamId)

		server, _ := singleton.ServerShared.Get(serverID)
		if server == nil {
			return errors.New("server not found")
		}

		taskData, err := json.Marshal(model.TaskNAT{
			StreamID: streamId,
			Host:     targetHost,
		})
		if err != nil {
			return err
		}

		if err := server.SendTask(&proto.Task{
			Type: model.TaskTypeNAT,
			Data: string(taskData),
		}); err != nil {
			return err
		}

		if err := rpcService.NezhaHandlerSingleton.UserConnected(streamId, conn); err != nil {
			return err
		}

		return rpcService.NezhaHandlerSingleton.StartStream(streamId, time.Second*10)
	}
	proto.RegisterNezhaServiceServer(server, rpcService.NezhaHandlerSingleton)
	// Unary interceptors and handlers run only after the request message has
	// arrived; gate unary calls at their headers like the streaming ones.
	return admitUnaryAtHeaders(server, rpcService.NezhaHandlerSingleton.Auth.Check, unaryMessageTimeout)
}
