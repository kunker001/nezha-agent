package packetcapture

import (
	"testing"
	"time"
)

func TestParseSIP(t *testing.T) {
	sipPayload := []byte("INVITE sip:1002@10.0.0.2 SIP/2.0\r\n" +
		"Via: SIP/2.0/UDP 10.0.0.1:5060;branch=z9hG4bK776asdhds\r\n" +
		"From: <sip:1001@10.0.0.1>;tag=1928301774\r\n" +
		"To: <sip:1002@10.0.0.2>\r\n" +
		"Call-ID: a84b4c76e66710@10.0.0.1\r\n" +
		"CSeq: 314159 INVITE\r\n" +
		"Content-Type: application/sdp\r\n" +
		"Content-Length: 0\r\n\r\n")

	if !isSIPPayload(5060, 5060, sipPayload) {
		t.Fatalf("expected isSIPPayload to return true")
	}

	summary := PacketSummary{No: 1, Timestamp: time.Now().Format("15:04:05.000000")}
	layers := []ProtocolLayer{}
	parseSIP(sipPayload, &summary, &layers)

	if summary.Protocol != "SIP" {
		t.Errorf("expected protocol SIP, got %s", summary.Protocol)
	}
	if len(layers) != 1 || layers[0].Name != "Session Initiation Protocol (SIP)" {
		t.Fatalf("unexpected SIP layers: %+v", layers)
	}
	if len(layers[0].Fields) < 6 {
		t.Errorf("expected parsed SIP headers, got %d fields", len(layers[0].Fields))
	}
	if summary.SIPMsgType != "INVITE" {
		t.Errorf("expected SIPMsgType INVITE, got %q", summary.SIPMsgType)
	}
}

func TestParseGB28181AndFilter(t *testing.T) {
	invitePayload := []byte("INVITE sip:34020000001320000001@10.0.0.2:5060 SIP/2.0\r\n" +
		"Via: SIP/2.0/UDP 10.0.0.1:5060;branch=z9hG4bK111\r\n" +
		"From: <sip:34020000002000000001@3402000000>;tag=abc\r\n" +
		"To: <sip:34020000001320000001@3402000000>\r\n" +
		"Subject: 34020000001320000001:0100000001,34020000002000000001:0\r\n" +
		"Call-ID: gb-invite-1@10.0.0.1\r\n" +
		"CSeq: 20 INVITE\r\n" +
		"Content-Type: APPLICATION/SDP\r\n" +
		"Content-Length: 42\r\n\r\n" +
		"v=0\r\no=34020000001320000001 0 0 IN IP4 10.0.0.1\r\nu=34020000001320000001:0\r\n")

	invitePkt := &RawPacket{No: 1, Data: invitePayload}
	var layers []ProtocolLayer
	parseSIP(invitePayload, &invitePkt.Summary, &layers)

	if invitePkt.Summary.SIPMsgType != "INVITE" {
		t.Fatalf("expected INVITE, got %q", invitePkt.Summary.SIPMsgType)
	}
	if len(invitePkt.Summary.GBChannelIDs) == 0 || invitePkt.Summary.GBChannelIDs[0] != "34020000001320000001" {
		t.Fatalf("expected primary GB channel ID 34020000001320000001, got %v", invitePkt.Summary.GBChannelIDs)
	}

	keepalivePayload := []byte("MESSAGE sip:34020000002000000001@10.0.0.1:5060 SIP/2.0\r\n" +
		"From: <sip:34020000001180000001@3402000000>;tag=ka1\r\n" +
		"To: <sip:34020000002000000001@3402000000>\r\n" +
		"CSeq: 42 MESSAGE\r\n" +
		"Content-Type: Application/MANSCDP+xml\r\n\r\n" +
		"<?xml version=\"1.0\" encoding=\"GB2312\"?>\r\n" +
		"<Notify>\r\n<CmdType>Keepalive</CmdType>\r\n<SN>123</SN>\r\n" +
		"<DeviceID>34020000001180000001</DeviceID>\r\n<Status>OK</Status>\r\n</Notify>\r\n")

	kaPkt := &RawPacket{No: 2, Data: keepalivePayload}
	layers = nil
	parseSIP(keepalivePayload, &kaPkt.Summary, &layers)

	if kaPkt.Summary.SIPMsgType != "MESSAGE" {
		t.Fatalf("expected MESSAGE, got %q", kaPkt.Summary.SIPMsgType)
	}
	if kaPkt.Summary.GBCmdType != "Keepalive" {
		t.Fatalf("expected GBCmdType Keepalive, got %q", kaPkt.Summary.GBCmdType)
	}

	respPayload := []byte("SIP/2.0 200 OK\r\n" +
		"From: <sip:34020000002000000001@3402000000>;tag=abc\r\n" +
		"To: <sip:34020000001320000001@3402000000>;tag=xyz\r\n" +
		"CSeq: 20 INVITE\r\n\r\n")

	respPkt := &RawPacket{No: 3, Data: respPayload}
	layers = nil
	parseSIP(respPayload, &respPkt.Summary, &layers)

	if respPkt.Summary.SIPMsgType != "200 OK" {
		t.Fatalf("expected '200 OK', got %q", respPkt.Summary.SIPMsgType)
	}

	nonSipPkt := &RawPacket{
		No:      4,
		Summary: PacketSummary{Protocol: "TCP", Info: "80 -> 12345 [ACK]"},
	}

	cases := []struct {
		name      string
		pkt       *RawPacket
		channelID string
		msgType   string
		want      bool
	}{
		{"empty filters match non-SIP", nonSipPkt, "", "", true},
		{"channel filter rejects non-SIP", nonSipPkt, "34020000001320000001", "", false},
		{"exact channel match on INVITE", invitePkt, "34020000001320000001", "", true},
		{"partial channel match", invitePkt, "1320000001", "", true},
		{"multi-ID comma match", invitePkt, "99999999999999999999, 34020000001320000001", "", true},
		{"non-matching channel", invitePkt, "34020000001320000099", "", false},
		{"SIP method INVITE match", invitePkt, "", "INVITE", true},
		{"SIP method mismatch", invitePkt, "", "REGISTER", false},
		{"combined channel + method match", invitePkt, "34020000001320000001", "INVITE", true},
		{"combined channel + wrong method", invitePkt, "34020000001320000001", "BYE", false},
		{"GB CmdType Keepalive match", kaPkt, "34020000001180000001", "GB:Keepalive", true},
		{"GB CmdType Catalog mismatch", kaPkt, "34020000001180000001", "GB:Catalog", false},
		{"SIP response 200 match", respPkt, "34020000001320000001", "200", true},
		{"SIP response 2xx match", respPkt, "", "2xx", true},
		{"SIP response all match", respPkt, "", "RESPONSE", true},
		{"SIP response 4xx mismatch", respPkt, "", "4xx", false},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := MatchesCaptureFilter(tc.pkt, tc.channelID, tc.msgType)
			if got != tc.want {
				t.Errorf("MatchesCaptureFilter(%q, %q) = %v, want %v", tc.channelID, tc.msgType, got, tc.want)
			}
		})
	}
}
