package controller

import (
	"archive/zip"
	"bytes"
	"encoding/base64"
	"encoding/binary"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"

	"github.com/nezhahq/nezha/model"
	"github.com/nezhahq/nezha/pkg/packetcapture"
)

type fakeCaptureAgentIO struct {
	reader *io.PipeReader
	writer *io.PipeWriter
	written bytes.Buffer
}

func (f *fakeCaptureAgentIO) Read(p []byte) (int, error) { return f.reader.Read(p) }
func (f *fakeCaptureAgentIO) Write(p []byte) (int, error) {
	return f.written.Write(p)
}
func (f *fakeCaptureAgentIO) Close() error {
	_ = f.writer.Close()
	return f.reader.Close()
}

func buildTestPcapPayload() []byte {
	var buf bytes.Buffer
	// 24-byte libpcap global header (little-endian microsecond, Ethernet linktype=1)
	var gh [24]byte
	binary.LittleEndian.PutUint32(gh[0:4], 0xa1b2c3d4)
	binary.LittleEndian.PutUint16(gh[4:6], 2)
	binary.LittleEndian.PutUint16(gh[6:8], 4)
	binary.LittleEndian.PutUint32(gh[16:20], 65535)
	binary.LittleEndian.PutUint32(gh[20:24], 1)
	buf.Write(gh[:])

	// Minimal Ethernet + IPv4 + UDP packet (14 + 20 + 8 + 4 = 46 bytes)
	frame := make([]byte, 46)
	binary.BigEndian.PutUint16(frame[12:14], 0x0800) // IPv4
	frame[14] = 0x45                                 // IPv4, IHL=5
	binary.BigEndian.PutUint16(frame[16:18], 32)     // total len
	frame[23] = 17                                   // UDP
	copy(frame[26:30], []byte{10, 0, 0, 1})          // src IP
	copy(frame[30:34], []byte{10, 0, 0, 2})          // dst IP
	binary.BigEndian.PutUint16(frame[34:36], 5060)   // src port
	binary.BigEndian.PutUint16(frame[36:38], 5060)   // dst port
	binary.BigEndian.PutUint16(frame[38:40], 12)     // UDP len
	copy(frame[42:46], []byte("PING"))

	var rh [16]byte
	binary.LittleEndian.PutUint32(rh[0:4], 1700000000)
	binary.LittleEndian.PutUint32(rh[4:8], 123456)
	binary.LittleEndian.PutUint32(rh[8:12], uint32(len(frame)))
	binary.LittleEndian.PutUint32(rh[12:16], uint32(len(frame)))
	buf.Write(rh[:])
	buf.Write(frame)
	return buf.Bytes()
}

func TestCaptureSessionPumpDetailExportAndPermissions(t *testing.T) {
	pr, pw := io.Pipe()
	agentIO := &fakeCaptureAgentIO{reader: pr, writer: pw}

	mgr := &captureSessionManager{sessions: make(map[string]*captureSession)}
	sess := &captureSession{
		ID:          "cap-test-1",
		ServerID:    7,
		ServerName:  "edge-1",
		UserID:      100,
		Command:     "tcpdump -i any -U -n -s 0 -w -",
		packets:     make([]*packetcapture.RawPacket, 0, 8),
		startTime:   time.Now(),
		subscribers: make(map[chan captureWSMessage]struct{}),
		manager:     mgr,
		stats: packetcapture.CaptureStats{
			SessionID: "cap-test-1",
			ServerID:  7,
			Running:   true,
			Protocols: map[string]int{},
		},
	}
	mgr.add(sess)

	origMgr := globalCaptureSessions
	globalCaptureSessions = mgr
	defer func() { globalCaptureSessions = origMgr }()

	done := make(chan struct{})
	go func() {
		defer close(done)
		sess.runPump(agentIO, "dummy-script\n")
	}()

	// Write simulated PTY framed base64 PCAP data
	pcapBytes := buildTestPcapPayload()
	encoded := base64.StdEncoding.EncodeToString(pcapBytes)
	_, _ = pw.Write([]byte("echo '__NZCAP_''BEGIN__'\r\n__NZCAP_BEGIN__\r\n" + encoded + "\r\n__NZCAP_END__\r\n"))
	_ = pw.Close()

	select {
	case <-done:
	case <-time.After(3 * time.Second):
		t.Fatal("runPump did not finish in time")
	}

	require.True(t, len(agentIO.written.Bytes()) > 0 && agentIO.written.Bytes()[0] == 0x00, "PTY command must be prefixed with 0x00")
	stats := sess.snapshotStats()
	require.False(t, stats.Running)
	require.Equal(t, 1, stats.TotalPackets)

	// Verify owner can inspect packet detail and export pcap
	gin.SetMode(gin.TestMode)
	rec := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(rec)
	c.Request = httptest.NewRequest(http.MethodGet, "/api/v1/capture/session/cap-test-1/packet/1", nil)
	c.Params = gin.Params{{Key: "id", Value: "cap-test-1"}, {Key: "no", Value: "1"}}
	c.Set(model.CtxKeyAuthorizedUser, &model.User{Common: model.Common{ID: 100}, Role: model.RoleMember})

	detail, err := getCapturePacketDetail(c)
	require.NoError(t, err)
	require.Equal(t, 1, detail.Summary.No)
	require.Equal(t, "10.0.0.1:5060", detail.Summary.SrcAddr)
	require.NotEmpty(t, detail.Layers)
	require.NotEmpty(t, detail.HexDump)

	// Verify export returns valid pcap starting with magic bytes
	exportRec := httptest.NewRecorder()
	ec, _ := gin.CreateTestContext(exportRec)
	ec.Request = httptest.NewRequest(http.MethodGet, "/api/v1/capture/session/cap-test-1/export", nil)
	ec.Params = gin.Params{{Key: "id", Value: "cap-test-1"}}
	ec.Set(model.CtxKeyAuthorizedUser, &model.User{Common: model.Common{ID: 100}, Role: model.RoleMember})
	_, err = exportCapturePcap(ec)
	require.ErrorIs(t, err, errNoop)
	require.Equal(t, http.StatusOK, exportRec.Code)
	require.Equal(t, pcapBytes, exportRec.Body.Bytes())

	// Verify another member is denied
	fc, _ := gin.CreateTestContext(httptest.NewRecorder())
	fc.Request = httptest.NewRequest(http.MethodGet, "/api/v1/capture/session/cap-test-1/packet/1", nil)
	fc.Params = gin.Params{{Key: "id", Value: "cap-test-1"}, {Key: "no", Value: "1"}}
	fc.Set(model.CtxKeyAuthorizedUser, &model.User{Common: model.Common{ID: 200}, Role: model.RoleMember})
	_, err = getCapturePacketDetail(fc)
	require.Error(t, err)
}

func TestCaptureSessionStopQuicklyUnblocksStream(t *testing.T) {
	pr, pw := io.Pipe()
	agentIO := &fakeCaptureAgentIO{reader: pr, writer: pw}

	mgr := &captureSessionManager{sessions: make(map[string]*captureSession)}
	sess := &captureSession{
		ID:          "cap-stop-fast",
		ServerID:    8,
		ServerName:  "edge-2",
		UserID:      100,
		Command:     "tcpdump -i any -U -n -s 0 -w -",
		packets:     make([]*packetcapture.RawPacket, 0, 8),
		startTime:   time.Now(),
		subscribers: make(map[chan captureWSMessage]struct{}),
		manager:     mgr,
		stats: packetcapture.CaptureStats{
			SessionID: "cap-stop-fast",
			ServerID:  8,
			Running:   true,
			Protocols: map[string]int{},
		},
	}
	mgr.add(sess)

	origMgr := globalCaptureSessions
	globalCaptureSessions = mgr
	defer func() { globalCaptureSessions = origMgr }()

	go sess.runPump(agentIO, "dummy-script\n")

	// Start stream without closing writer (simulates ongoing idle/live tcpdump)
	pcapBytes := buildTestPcapPayload()
	encoded := base64.StdEncoding.EncodeToString(pcapBytes)
	_, _ = pw.Write([]byte("__NZCAP_BEGIN__\r\n" + encoded + "\r\n"))

	time.Sleep(50 * time.Millisecond)

	start := time.Now()
	gin.SetMode(gin.TestMode)
	sc, _ := gin.CreateTestContext(httptest.NewRecorder())
	sc.Request = httptest.NewRequest(http.MethodPost, "/api/v1/capture/session/cap-stop-fast/stop", nil)
	sc.Params = gin.Params{{Key: "id", Value: "cap-stop-fast"}}
	sc.Set(model.CtxKeyAuthorizedUser, &model.User{Common: model.Common{ID: 100}, Role: model.RoleMember})

	resp, err := stopCaptureSession(sc)
	require.NoError(t, err)
	st, ok := resp.(packetcapture.CaptureStats)
	require.True(t, ok)
	require.False(t, st.Running, "stopCaptureSession must immediately mark Running=false")
	require.Less(t, time.Since(start), 350*time.Millisecond)

	select {
	case <-sess.waitDone():
	case <-time.After(500 * time.Millisecond):
		t.Fatal("capture session did not finish promptly after stop")
	}
}

func buildTestTCPPcapPayload() []byte {
	var buf bytes.Buffer
	var gh [24]byte
	binary.LittleEndian.PutUint32(gh[0:4], 0xa1b2c3d4)
	binary.LittleEndian.PutUint16(gh[4:6], 2)
	binary.LittleEndian.PutUint16(gh[6:8], 4)
	binary.LittleEndian.PutUint32(gh[16:20], 65535)
	binary.LittleEndian.PutUint32(gh[20:24], 1)
	buf.Write(gh[:])

	writeTCPPkt := func(srcIP string, srcPort uint16, dstIP string, dstPort uint16, payload string) {
		frame := make([]byte, 14+20+20+len(payload))
		binary.BigEndian.PutUint16(frame[12:14], 0x0800)
		frame[14] = 0x45
		binary.BigEndian.PutUint16(frame[16:18], uint16(20+20+len(payload)))
		frame[23] = 6
		copy(frame[26:30], net.ParseIP(srcIP).To4())
		copy(frame[30:34], net.ParseIP(dstIP).To4())
		binary.BigEndian.PutUint16(frame[34:36], srcPort)
		binary.BigEndian.PutUint16(frame[36:38], dstPort)
		frame[46] = 0x50
		copy(frame[54:], []byte(payload))

		var rh [16]byte
		binary.LittleEndian.PutUint32(rh[0:4], 1700000001)
		binary.LittleEndian.PutUint32(rh[4:8], 0)
		binary.LittleEndian.PutUint32(rh[8:12], uint32(len(frame)))
		binary.LittleEndian.PutUint32(rh[12:16], uint32(len(frame)))
		buf.Write(rh[:])
		buf.Write(frame)
	}

	// Client 1: 192.168.1.10:50001 <-> 10.0.0.5:5060 (2 packets)
	writeTCPPkt("192.168.1.10", 50001, "10.0.0.5", 5060, "C1-REQ")
	writeTCPPkt("10.0.0.5", 5060, "192.168.1.10", 50001, "C1-RSP")
	// Client 2: 192.168.1.11:50002 -> 10.0.0.5:5060 (1 packet)
	writeTCPPkt("192.168.1.11", 50002, "10.0.0.5", 5060, "C2-REQ")
	// Unselected client 3: should be ignored
	writeTCPPkt("192.168.1.99", 59999, "10.0.0.5", 5060, "C3-IGN")

	return buf.Bytes()
}

func TestMultiCaptureSessionPerClientFilesAndExport(t *testing.T) {
	pr, pw := io.Pipe()
	agentIO := &fakeCaptureAgentIO{reader: pr, writer: pw}

	mgr := &multiCaptureSessionManager{sessions: make(map[string]*multiCaptureSession)}
	cfg := packetcapture.MultiCaptureConfig{
		ServerID:  9,
		Interface: "any",
		Port:      5060,
		MatchMode: "endpoint",
		Clients: []packetcapture.MultiCaptureClientTarget{
			{RemoteIP: "192.168.1.10", RemotePort: 50001},
			{RemoteIP: "192.168.1.11", RemotePort: 50002},
		},
	}
	require.NoError(t, packetcapture.NormalizeAndValidateMultiCaptureConfig(&cfg))

	sess, err := newMultiCaptureSession("multi-test-1", 9, "node-9", 100, cfg, "tcpdump ...", mgr)
	require.NoError(t, err)
	mgr.add(sess)
	defer mgr.remove(sess.ID)

	origMgr := globalMultiCaptureSessions
	globalMultiCaptureSessions = mgr
	defer func() { globalMultiCaptureSessions = origMgr }()

	done := make(chan struct{})
	go func() {
		defer close(done)
		sess.runPump(agentIO, "dummy-script\n")
	}()

	encoded := base64.StdEncoding.EncodeToString(buildTestTCPPcapPayload())
	_, _ = pw.Write([]byte("__NZCAP_BEGIN__\r\n" + encoded + "\r\n__NZCAP_END__\r\n"))
	_ = pw.Close()

	select {
	case <-done:
	case <-time.After(3 * time.Second):
		t.Fatal("multiCaptureSession.runPump did not finish in time")
	}

	st := sess.snapshotStatus()
	require.False(t, st.Running)
	require.Equal(t, int64(3), st.TotalPackets)
	require.Len(t, st.Clients, 2)
	require.Equal(t, int64(2), st.Clients[0].Packets)
	require.Equal(t, int64(1), st.Clients[1].Packets)

	// Export single client pcap
	gin.SetMode(gin.TestMode)
	rec1 := httptest.NewRecorder()
	c1, _ := gin.CreateTestContext(rec1)
	c1.Request = httptest.NewRequest(http.MethodGet, "/api/v1/capture/multi/multi-test-1/client/192.168.1.10_50001/export", nil)
	c1.Params = gin.Params{{Key: "id", Value: "multi-test-1"}, {Key: "clientKey", Value: "192.168.1.10_50001"}}
	c1.Set(model.CtxKeyAuthorizedUser, &model.User{Common: model.Common{ID: 100}, Role: model.RoleMember})
	_, err = exportCaptureMultiClientPcap(c1)
	require.ErrorIs(t, err, errNoop)
	require.Equal(t, http.StatusOK, rec1.Code)
	sr1, err := packetcapture.NewStreamReader(bytes.NewReader(rec1.Body.Bytes()))
	require.NoError(t, err)
	pCount1 := 0
	for {
		if _, rerr := sr1.ReadNext(pCount1 + 1); rerr != nil {
			break
		}
		pCount1++
	}
	require.Equal(t, 2, pCount1)

	// Export zip containing both separate files
	zipRec := httptest.NewRecorder()
	zc, _ := gin.CreateTestContext(zipRec)
	zc.Request = httptest.NewRequest(http.MethodGet, "/api/v1/capture/multi/multi-test-1/export-all", nil)
	zc.Params = gin.Params{{Key: "id", Value: "multi-test-1"}}
	zc.Set(model.CtxKeyAuthorizedUser, &model.User{Common: model.Common{ID: 100}, Role: model.RoleMember})
	_, err = exportCaptureMultiAllZip(zc)
	require.ErrorIs(t, err, errNoop)
	require.Equal(t, http.StatusOK, zipRec.Code)

	zr, err := zip.NewReader(bytes.NewReader(zipRec.Body.Bytes()), int64(zipRec.Body.Len()))
	require.NoError(t, err)
	require.Len(t, zr.File, 2)

	// Non-owner member is denied
	fc, _ := gin.CreateTestContext(httptest.NewRecorder())
	fc.Request = httptest.NewRequest(http.MethodGet, "/api/v1/capture/multi/multi-test-1/status", nil)
	fc.Params = gin.Params{{Key: "id", Value: "multi-test-1"}}
	fc.Set(model.CtxKeyAuthorizedUser, &model.User{Common: model.Common{ID: 200}, Role: model.RoleMember})
	_, err = getMultiCaptureStatus(fc)
	require.Error(t, err)
}
