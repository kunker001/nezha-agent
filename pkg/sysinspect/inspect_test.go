package sysinspect

import (
	"encoding/json"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestSanitizeRemotePath(t *testing.T) {
	p, err := SanitizeRemotePath("")
	require.NoError(t, err)
	require.Equal(t, "/", p)

	p, err = SanitizeRemotePath("/var/log/../lib/")
	require.NoError(t, err)
	require.Equal(t, "/var/lib", p)

	_, err = SanitizeRemotePath("relative/path")
	require.Error(t, err)

	_, err = SanitizeRemotePath("/tmp/bad\npath")
	require.Error(t, err)

	_, err = SanitizeRemotePath("/tmp/bad\x00path")
	require.Error(t, err)
}

func TestParseDiskOverview(t *testing.T) {
	raw := `===DF_BYTES===
FMT=GNU
Filesystem     Type     1B-blocks        Used   Available Capacity Mounted on
/dev/sda1      ext4   107374182400 53687091200 53687091200      50% /
tmpfs          tmpfs    4294967296   104857600  4190109696       3% /run
/dev/sdb1      xfs    214748364800 21474836480 193273528320     10% /data
===DF_INODES===
Filesystem       Inodes  IUsed   IFree IUse% Mounted on
/dev/sda1       6553600 655360 5898240   10% /
tmpfs           1048576   1024 1047552    1% /run
/dev/sdb1      13107200  13107 13094093   1% /data
`
	ov := ParseDiskOverview(raw, 5, "storage-1")
	require.Equal(t, 2, ov.PhysicalCount)
	require.Equal(t, 1, ov.VirtualCount)
	require.Equal(t, int64(322122547200), ov.TotalBytes)
	require.Equal(t, int64(75161927680), ov.UsedBytes)
	require.Len(t, ov.Partitions, 3)
	require.Equal(t, "/", ov.Partitions[0].MountPoint)
	require.False(t, ov.Partitions[0].IsVirtual)
	require.InDelta(t, 10.0, ov.Partitions[0].InodePercent, 0.01)
	require.True(t, ov.Partitions[2].IsVirtual)
}

func TestParseDiskDirOutput(t *testing.T) {
	gnuOut := `===DU===
UNIT=B
5000	/var
3000	/var/log
1500	/var/lib
500	/var/app.log
===META===
dir	1700000001|755	/var/log
dir	1700000002|755	/var/lib
file	1700000003|644	/var/app.log
`
	res, err := ParseDiskDirOutput(gnuOut, 1, "/var", 42)
	require.NoError(t, err)
	require.Equal(t, "/", res.ParentPath)
	require.Equal(t, int64(5000), res.TotalBytes)
	require.Len(t, res.Entries, 3)
	require.Equal(t, "log", res.Entries[0].Name)
	require.Equal(t, "dir", res.Entries[0].Type)
	require.InDelta(t, 60.0, res.Entries[0].Percent, 0.01)
	require.Equal(t, "file", res.Entries[2].Type)
	require.Equal(t, "644", res.Entries[2].Mode)

	// BusyBox KB fallback
	kbOut := `===DU===
UNIT=KB
10	/tmp
6	/tmp/big.bin
===META===
file	1700000005|600	/tmp/big.bin
`
	kbRes, err := ParseDiskDirOutput(kbOut, 1, "/tmp", 10)
	require.NoError(t, err)
	require.Equal(t, int64(10*1024), kbRes.TotalBytes)
	require.Equal(t, int64(6*1024), kbRes.Entries[0].SizeBytes)

	// Missing directory error
	_, err = ParseDiskDirOutput("===ERR===\nNOT_DIR\n", 1, "/nope", 5)
	require.Error(t, err)

	// Empty directory must produce non-nil Entries slice (JSON "entries": [], never null)
	emptyRes, err := ParseDiskDirOutput("===DU===\nUNIT=B\n4096\t/empty\n===META===\n", 1, "/empty", 3)
	require.NoError(t, err)
	require.NotNil(t, emptyRes.Entries)
	require.Empty(t, emptyRes.Entries)
	rawJSON, jErr := json.Marshal(emptyRes)
	require.NoError(t, jErr)
	require.Contains(t, string(rawJSON), `"entries":[]`)

	// Script capability probe must target /dev/null rather than scanning $TARGET
	script := BuildDiskDirScript("/", true)
	require.Contains(t, script, "du -B1 --max-depth=0 /dev/null")
	require.NotContains(t, script, `du -s -B1 "$TARGET"`)
}

func TestParseLargeFilesOutput(t *testing.T) {
	raw := `===LARGE_FILES===
FMT=GNU
1073741824	1700000100.123	/var/log/nginx/access.log
524288000	1700000050.000	/opt/backup/db.tar.gz
262144000	1700000020.000	/var/log/app.log
104857600	1700000010.000	/opt/bin/worker
`
	res, err := ParseLargeFilesOutput(raw, 2, "/", 50, 88)
	require.NoError(t, err)
	require.Equal(t, 4, res.TotalFound)
	require.Equal(t, int64(1073741824+524288000+262144000+104857600), res.TotalBytes)
	require.Equal(t, ".log", res.Files[0].Extension)
	require.Equal(t, ".tar.gz", res.Files[1].Extension)
	require.Equal(t, "(无后缀)", res.Files[3].Extension)
	require.Equal(t, ".log", res.ByExtension[0].Extension)
	require.Equal(t, 2, res.ByExtension[0].Count)
}

func TestParseResourceSnapshot(t *testing.T) {
	raw := `===STAT1===
cpu  1000 0 500 8000 500 0 0 0 0 0
cpu0 500 0 250 4000 250 0 0 0 0 0
cpu1 500 0 250 4000 250 0 0 0 0 0
===STAT2===
cpu  1300 0 600 8500 600 0 0 0 0 0
cpu0 700 0 300 4200 300 0 0 0 0 0
cpu1 600 0 300 4300 300 0 0 0 0 0
===MEMINFO===
MemTotal:       16384000 kB
MemFree:         2000000 kB
MemAvailable:   10000000 kB
Buffers:          500000 kB
Cached:          7000000 kB
Slab:             800000 kB
SReclaimable:     500000 kB
SUnreclaim:       300000 kB
Shmem:            100000 kB
SwapTotal:       4096000 kB
SwapFree:        3072000 kB
===LOADAVG===
1.25 0.95 0.80 3/215 12345
===UPTIME===
86400.50 172000.00
===CPUINFO===
model name	: AMD EPYC 7763 64-Core Processor
cpu MHz		: 2445.400
2
===TOP_CPU===
FMT=PROCPS
  1234 root      45.2  3.5  573440 1200000 Ssl 05:12:00 ffmpeg /usr/bin/ffmpeg -i rtsp://cam
===TOP_MEM===
FMT=PROCPS
  2233 postgres  12.1 25.0 4096000 8192000 Ss  2-01:00:00 postgres postgres: writer process
`
	snap := ParseResourceSnapshot(raw, 4, "db-1")
	require.Equal(t, "AMD EPYC 7763 64-Core Processor", snap.CPU.Model)
	require.Equal(t, 2, snap.CPU.Cores)
	require.InDelta(t, 2445.4, snap.CPU.MHz, 0.1)
	// Delta total = 300+100+500+100 = 1000; idle+iowait = 500+100 = 600 -> usage = 40%
	require.InDelta(t, 40.0, snap.CPU.UsagePercent, 0.01)
	require.InDelta(t, 30.0, snap.CPU.UserPercent, 0.01)
	require.InDelta(t, 10.0, snap.CPU.SysPercent, 0.01)
	require.InDelta(t, 10.0, snap.CPU.IOWaitPct, 0.01)
	require.Len(t, snap.CPU.PerCore, 2)
	// cpu0: dUser=200 dSys=50 dIdle=200 dIO=50 -> dt=500 -> usage=50%
	require.InDelta(t, 50.0, snap.CPU.PerCore[0].Usage, 0.01)

	require.InDelta(t, 1.25, snap.CPU.Load1, 0.001)
	require.Equal(t, 3, snap.CPU.RunningProcs)
	require.Equal(t, 215, snap.CPU.TotalProcs)
	require.Equal(t, int64(86400), snap.CPU.UptimeSec)

	require.Equal(t, int64(16384000*1024), snap.Memory.TotalBytes)
	require.Equal(t, int64(6384000*1024), snap.Memory.UsedBytes)
	require.InDelta(t, 38.96, snap.Memory.UsedPercent, 0.05)
	require.InDelta(t, 25.0, snap.Memory.SwapUsedPercent, 0.01)

	require.Len(t, snap.TopCPUProcesses, 1)
	require.Equal(t, 1234, snap.TopCPUProcesses[0].PID)
	require.Equal(t, int64(573440*1024), snap.TopCPUProcesses[0].RSSBytes)
	require.Equal(t, "/usr/bin/ffmpeg -i rtsp://cam", snap.TopCPUProcesses[0].Command)

	require.Len(t, snap.TopMemProcesses, 1)
	require.Equal(t, "postgres", snap.TopMemProcesses[0].User)
}
