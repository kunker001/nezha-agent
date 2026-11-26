package packetcapture

import (
	"bytes"
	"encoding/base64"
	"io"
	"strings"
	"testing"
	"time"
)

func TestListAndMatchBuiltinPackages(t *testing.T) {
	pkgs := ListBuiltinPackages()
	if len(pkgs) != 4 {
		t.Fatalf("expected 4 builtin packages, got %d", len(pkgs))
	}
	matched := MatchBuiltinPackage("x86_64")
	if matched == nil || matched.Arch != "x86_64" {
		t.Fatalf("expected x86_64 match, got %+v", matched)
	}
	data, pkg, fullSHA, err := ReadBuiltinPackage(matched.ID)
	if err != nil {
		t.Fatalf("ReadBuiltinPackage failed: %v", err)
	}
	if int64(len(data)) != pkg.Size || len(fullSHA) != 64 {
		t.Fatalf("unexpected binary size=%d pkg.Size=%d sha=%s", len(data), pkg.Size, fullSHA)
	}
}

func TestParseEnvOutput(t *testing.T) {
	raw := `===OS_RELEASE===
PRETTY_NAME="Ubuntu 24.04 LTS"
ID=ubuntu
VERSION_ID="24.04"
===UNAME===
x86_64
6.8.0-generic
===UID===
0
===SUDO===
yes
===TCPDUMP===
PATH=/usr/sbin/tcpdump
tcpdump version 4.99.4
===IFACES===
lo|127.0.0.1/8
eth0|10.0.0.12/24
---LINKS---
lo
eth0
docker0
`
	env := ParseEnvOutput(raw, 42, "node-1")
	if env.OSName != "Ubuntu 24.04 LTS" || env.NormalizedArch != "x86_64" || !env.HasTcpdump || env.TcpdumpPath != "/usr/sbin/tcpdump" {
		t.Fatalf("unexpected env: %+v", env)
	}
	if len(env.Interfaces) != 4 || env.Interfaces[0].Name != "any" || env.Interfaces[2].IP != "10.0.0.12/24" {
		t.Fatalf("unexpected interfaces: %+v", env.Interfaces)
	}
	if env.MatchedPackageID != "builtin-x86_64-static" {
		t.Fatalf("unexpected matched package: %s", env.MatchedPackageID)
	}
}

func TestFramedBase64StreamSkipsEchoAndExtractsPayload(t *testing.T) {
	payload := []byte("hello-pcap-binary-\x00\x01\x02\xff-data")
	b64 := base64.StdEncoding.EncodeToString(payload)
	ptyStream := strings.Join([]string{
		"root@host:~# stty -echo; printf '\\n__NZCAP_''BEGIN__\\n'; tcpdump | base64; printf '\\n__NZCAP_''END__\\n'",
		"",
		"__NZCAP_BEGIN__",
		b64[:12] + "\r",
		b64[12:] + "\r",
		"__NZCAP_END__",
		"tcpdump: listening on any",
	}, "\n") + "\n"

	fs := NewFramedBase64Stream(bytes.NewBufferString(ptyStream))
	got, err := io.ReadAll(fs)
	if err != nil {
		t.Fatalf("ReadAll failed: %v", err)
	}
	if !bytes.Equal(got, payload) {
		t.Fatalf("payload mismatch: got %x want %x", got, payload)
	}
	time.Sleep(20 * time.Millisecond)
	if !strings.Contains(fs.TrailingStderr(), "tcpdump: listening on any") {
		t.Fatalf("expected trailing stderr, got %q", fs.TrailingStderr())
	}
}

func TestValidateAndBuildTcpdumpCommand(t *testing.T) {
	if err := ValidateCaptureConfig(CaptureConfig{Interface: "eth0; rm -rf /"}); err == nil {
		t.Fatal("expected invalid interface error")
	}
	if err := ValidateCaptureConfig(CaptureConfig{SrcIP: "not-an-ip"}); err == nil {
		t.Fatal("expected invalid srcIp error")
	}
	cfg := CaptureConfig{
		Interface:   "eth0",
		SrcIP:       "192.168.1.10",
		Filter:      "port 5060",
		ExcludeSSH:  true,
		Promiscuous: true,
		MaxPackets:  500,
	}
	if err := ValidateCaptureConfig(cfg); err != nil {
		t.Fatalf("unexpected validation error: %v", err)
	}
	cmd, display := BuildTcpdumpCommand(cfg, ServerEnvInfo{IsRoot: true, TcpdumpPath: "/usr/sbin/tcpdump"})
	if !strings.Contains(cmd, "src host 192.168.1.10 and (port 5060) and not port 22") || cmd != display {
		t.Fatalf("unexpected tcpdump command: %s", cmd)
	}
}
