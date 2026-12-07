package packetcapture

import (
	"encoding/binary"
	"net"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestParseTCPClientsOutput_SS(t *testing.T) {
	raw := `===LISTEN===
SRC=ss
LISTEN 0 128 0.0.0.0:5060 0.0.0.0:* users:(("gbserver",pid=1021,fd=8))
LISTEN 0 511 [::]:8080 [::]:* users:(("nginx",pid=55,fd=6))
===CLIENTS===
SRC=ss
ESTAB 0 0 10.0.0.5:5060 192.168.1.100:54321 users:(("gbserver",pid=1021,fd=12))
ESTAB 0 128 [::ffff:10.0.0.5]:5060 [::ffff:192.168.1.101]:55123 users:(("gbserver",pid=1021,fd=14))
TIME-WAIT 0 0 [2001:db8::5]:5060 [2001:db8::99]:61000
LISTEN 0 128 0.0.0.0:5060 0.0.0.0:*
`
	resp := ParseTCPClientsOutput(raw, 7, "media-1", 5060)
	require.Equal(t, "ss", resp.Source)
	require.Len(t, resp.ListeningPorts, 2)
	require.Equal(t, 5060, resp.ListeningPorts[0].Port)
	require.Equal(t, "gbserver (pid=1021)", resp.ListeningPorts[0].Process)
	require.Equal(t, 8080, resp.ListeningPorts[1].Port)

	require.Len(t, resp.Clients, 3)
	require.Equal(t, "192.168.1.100", resp.Clients[0].RemoteIP)
	require.Equal(t, 54321, resp.Clients[0].RemotePort)
	require.Equal(t, "ESTABLISHED", resp.Clients[0].State)
	require.Equal(t, "gbserver (pid=1021)", resp.Clients[0].Process)

	require.Equal(t, "192.168.1.101", resp.Clients[1].RemoteIP)
	require.Equal(t, 55123, resp.Clients[1].RemotePort)
	require.Equal(t, int64(128), resp.Clients[1].SendQ)

	require.Equal(t, "2001:db8::99", resp.Clients[2].RemoteIP)
	require.Equal(t, "TIME_WAIT", resp.Clients[2].State)
}

func TestParseTCPClientsOutput_NetstatAndProc(t *testing.T) {
	netstatRaw := `===LISTEN===
SRC=netstat
tcp        0      0 0.0.0.0:9000            0.0.0.0:*               LISTEN      4321/myproc
===CLIENTS===
SRC=netstat
tcp        0      0 10.1.1.2:9000           172.16.0.10:33445       ESTABLISHED 4321/myproc
tcp        0      0 10.1.1.2:22             172.16.0.99:55555       ESTABLISHED 999/sshd
`
	nsResp := ParseTCPClientsOutput(netstatRaw, 1, "node-a", 9000)
	require.Equal(t, "netstat", nsResp.Source)
	require.Len(t, nsResp.ListeningPorts, 1)
	require.Equal(t, "myproc (pid=4321)", nsResp.ListeningPorts[0].Process)
	require.Len(t, nsResp.Clients, 1)
	require.Equal(t, "172.16.0.10", nsResp.Clients[0].RemoteIP)
	require.Equal(t, 33445, nsResp.Clients[0].RemotePort)

	// /proc/net/tcp: local 10.0.0.1:8080 -> 0100000A:1F90, remote 192.168.1.50:40000 -> 3201A8C0:9C40, state 01
	procRaw := `===LISTEN===
SRC=proc
  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode
   0: 00000000:1F90 00000000:0000 0A 00000000:00000000 00:00000000 00000000     0        0 100
---TCP6---
===CLIENTS===
SRC=proc
  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode
   0: 0100000A:1F90 3201A8C0:9C40 01 00000002:00000001 00:00000000 00000000     0        0 101
---TCP6---
`
	procResp := ParseTCPClientsOutput(procRaw, 2, "node-b", 8080)
	require.Equal(t, "proc", procResp.Source)
	require.Len(t, procResp.ListeningPorts, 1)
	require.Equal(t, 8080, procResp.ListeningPorts[0].Port)
	require.Len(t, procResp.Clients, 1)
	require.Equal(t, "192.168.1.50", procResp.Clients[0].RemoteIP)
	require.Equal(t, 40000, procResp.Clients[0].RemotePort)
	require.Equal(t, "ESTABLISHED", procResp.Clients[0].State)
	require.Equal(t, int64(2), procResp.Clients[0].SendQ)
	require.Equal(t, int64(1), procResp.Clients[0].RecvQ)
}

func TestExtractTCPEndpoints(t *testing.T) {
	// Ethernet + IPv4 + TCP
	ethTCP := make([]byte, 14+20+20)
	binary.BigEndian.PutUint16(ethTCP[12:14], 0x0800)
	ethTCP[14] = 0x45
	ethTCP[23] = 6
	copy(ethTCP[26:30], net.ParseIP("192.168.1.20").To4())
	copy(ethTCP[30:34], net.ParseIP("10.0.0.5").To4())
	binary.BigEndian.PutUint16(ethTCP[34:36], 51234)
	binary.BigEndian.PutUint16(ethTCP[36:38], 5060)

	sip, sp, dip, dp, ok := ExtractTCPEndpoints(1, ethTCP)
	require.True(t, ok)
	require.Equal(t, "192.168.1.20", sip)
	require.Equal(t, uint16(51234), sp)
	require.Equal(t, "10.0.0.5", dip)
	require.Equal(t, uint16(5060), dp)

	// SLL (113) + VLAN (0x8100) + IPv4 + TCP
	sllVlanTCP := make([]byte, 16+4+20+20)
	binary.BigEndian.PutUint16(sllVlanTCP[14:16], 0x8100)
	binary.BigEndian.PutUint16(sllVlanTCP[18:20], 0x0800)
	sllVlanTCP[20] = 0x45
	sllVlanTCP[29] = 6
	copy(sllVlanTCP[32:36], net.ParseIP("10.0.0.5").To4())
	copy(sllVlanTCP[36:40], net.ParseIP("192.168.1.20").To4())
	binary.BigEndian.PutUint16(sllVlanTCP[40:42], 5060)
	binary.BigEndian.PutUint16(sllVlanTCP[42:44], 51234)

	sip, sp, dip, dp, ok = ExtractTCPEndpoints(113, sllVlanTCP)
	require.True(t, ok)
	require.Equal(t, "10.0.0.5", sip)
	require.Equal(t, uint16(5060), sp)
	require.Equal(t, "192.168.1.20", dip)
	require.Equal(t, uint16(51234), dp)

	// Ethernet + IPv6 + TCP
	eth6 := make([]byte, 14+40+20)
	binary.BigEndian.PutUint16(eth6[12:14], 0x86dd)
	eth6[20] = 6 // nextHdr = TCP
	copy(eth6[22:38], net.ParseIP("2001:db8::10").To16())
	copy(eth6[38:54], net.ParseIP("2001:db8::20").To16())
	binary.BigEndian.PutUint16(eth6[54:56], 44444)
	binary.BigEndian.PutUint16(eth6[56:58], 8080)

	sip, sp, dip, dp, ok = ExtractTCPEndpoints(1, eth6)
	require.True(t, ok)
	require.Equal(t, "2001:db8::10", sip)
	require.Equal(t, uint16(44444), sp)
	require.Equal(t, "2001:db8::20", dip)
	require.Equal(t, uint16(8080), dp)

	// UDP should return ok=false
	ethTCP[23] = 17
	_, _, _, _, ok = ExtractTCPEndpoints(1, ethTCP)
	require.False(t, ok)
}

func TestNormalizeAndBuildMultiTcpdumpCommand(t *testing.T) {
	cfg := MultiCaptureConfig{
		ServerID:  3,
		Port:      5060,
		MatchMode: "endpoint",
		Clients: []MultiCaptureClientTarget{
			{RemoteIP: "::ffff:192.168.1.10", RemotePort: 50001},
			{RemoteIP: "192.168.1.10", RemotePort: 50001}, // duplicate
			{RemoteIP: "192.168.1.11", RemotePort: 50002},
		},
	}
	require.NoError(t, NormalizeAndValidateMultiCaptureConfig(&cfg))
	require.Len(t, cfg.Clients, 2)
	require.Equal(t, "192.168.1.10_50001", cfg.Clients[0].Key)

	env := ServerEnvInfo{TcpdumpPath: "/usr/bin/tcpdump", IsRoot: false, CanSudo: true}
	base, display := BuildMultiTcpdumpCommand(cfg, env)
	require.True(t, strings.HasPrefix(base, "sudo -n "))
	require.Contains(t, display, "tcp and port 5060 and ((host 192.168.1.10 and port 50001) or (host 192.168.1.11 and port 50002))")

	// IP mode + >20 clients falls back to port-only BPF
	cfgIP := MultiCaptureConfig{
		ServerID:  3,
		Port:      80,
		MatchMode: "ip",
	}
	for i := 1; i <= 25; i++ {
		cfgIP.Clients = append(cfgIP.Clients, MultiCaptureClientTarget{
			RemoteIP:   net.IPv4(10, 0, 0, byte(i)).String(),
			RemotePort: 10000 + i,
		})
	}
	require.NoError(t, NormalizeAndValidateMultiCaptureConfig(&cfgIP))
	require.Equal(t, "10.0.0.1", cfgIP.Clients[0].Key)
	baseIP, _ := BuildMultiTcpdumpCommand(cfgIP, ServerEnvInfo{IsRoot: true})
	require.Contains(t, baseIP, "'tcp and port 80'")
}
