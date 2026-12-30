package main

import (
	"errors"
	"io"
	"os"
	"os/exec"
	"strings"
	"sync"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

func init() {
	windowsBuild = windows.RtlGetVersion().BuildNumber
}

type consolePipes struct {
	io.ReadCloser
	io.Writer
}

func (p consolePipes) Close() error {
	// Once done is closed, readOutput can abandon a full queue. Keep consuming
	// the pipe until ConPTY finishes flushing, even if the tab has gone away.
	go func() {
		_, _ = io.Copy(io.Discard, p.ReadCloser)
		_ = p.ReadCloser.Close()
	}()
	return nil
}

func startTerminal(dir string, cols, rows uint16, resume string) (*terminalSession, error) {
	if windowsBuild < 17763 {
		return nil, errors.New("the terminal requires Windows 10 version 1809 or later")
	}
	shell, err := exec.LookPath("pwsh.exe")
	if err != nil {
		shell, err = exec.LookPath("powershell.exe")
		if err != nil {
			return nil, err
		}
	}
	if info, err := os.Stat(dir); err != nil || !info.IsDir() {
		dir, err = os.UserHomeDir()
		if err != nil {
			return nil, err
		}
	}
	cwd, err := windows.UTF16PtrFromString(dir)
	if err != nil {
		return nil, err
	}

	// ConPTY requires synchronous pipes. Only the parent keeps input and output.
	var inRead, inWrite, outRead, outWrite windows.Handle
	if err := windows.CreatePipe(&inRead, &inWrite, nil, 0); err != nil {
		return nil, err
	}
	defer windows.CloseHandle(inRead)
	input := os.NewFile(uintptr(inWrite), "terminal input")
	if err := windows.CreatePipe(&outRead, &outWrite, nil, 0); err != nil {
		input.Close()
		return nil, err
	}
	defer windows.CloseHandle(outWrite)
	output := os.NewFile(uintptr(outRead), "terminal output")
	var console windows.Handle
	size := windows.Coord{X: int16(cols), Y: int16(rows)}
	if err := windows.CreatePseudoConsole(size, inRead, outWrite, 0, &console); err != nil {
		input.Close()
		output.Close()
		return nil, err
	}
	proc, err := launchPowerShell(shell, cwd, console)
	if err != nil {
		input.Close()
		output.Close()
		windows.ClosePseudoConsole(console)
		return nil, err
	}
	windows.CloseHandle(proc.Thread)

	// Keep stop independent of a resize or console close waiting for output.
	var processMu, consoleMu sync.Mutex
	return &terminalSession{
		ReadWriteCloser: consolePipes{output, input},
		resize: func(cols, rows uint16) error {
			consoleMu.Lock()
			defer consoleMu.Unlock()
			if console == 0 {
				return nil
			}
			return windows.ResizePseudoConsole(console, windows.Coord{X: int16(cols), Y: int16(rows)})
		},
		stop: func() {
			processMu.Lock()
			defer processMu.Unlock()
			if proc.Process != 0 {
				_ = windows.TerminateProcess(proc.Process, 1)
			}
		},
		wait: func() {
			_, _ = windows.WaitForSingleObject(proc.Process, windows.INFINITE)
			processMu.Lock()
			windows.CloseHandle(proc.Process)
			proc.Process = 0
			processMu.Unlock()

			// Closing the console on shell exit also delivers EOF to readOutput.
			consoleMu.Lock()
			windows.ClosePseudoConsole(console)
			console = 0
			consoleMu.Unlock()
			input.Close()
		},
		assistantActive: windowsAssistantCheck(proc.ProcessId),
		output:          make(chan []byte, 8),
		done:            make(chan struct{}),
	}, nil
}

func launchPowerShell(shell string, cwd *uint16, console windows.Handle) (windows.ProcessInformation, error) {
	var proc windows.ProcessInformation
	attrs, err := windows.NewProcThreadAttributeList(1)
	if err != nil {
		return proc, err
	}
	defer attrs.Delete()
	// This attribute takes the opaque HPCON value itself, not its address.
	value := *(*unsafe.Pointer)(unsafe.Pointer(&console))
	if err := attrs.Update(windows.PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE, value, unsafe.Sizeof(console)); err != nil {
		return proc, err
	}
	var startup windows.StartupInfoEx
	startup.Cb = uint32(unsafe.Sizeof(startup))
	startup.ProcThreadAttributeList = attrs.List()
	app, err := windows.UTF16PtrFromString(shell)
	if err != nil {
		return proc, err
	}
	command, err := windows.UTF16PtrFromString(windows.ComposeCommandLine([]string{shell}))
	if err != nil {
		return proc, err
	}
	err = windows.CreateProcess(app, command, nil, nil, false, windows.EXTENDED_STARTUPINFO_PRESENT,
		nil, cwd, &startup.StartupInfo, &proc)
	return proc, err
}

func windowsAssistantCheck(shell uint32) func() bool {
	var mu sync.Mutex
	var next time.Time
	var active bool
	return func() bool {
		mu.Lock()
		defer mu.Unlock()
		if time.Now().After(next) {
			active = hasAssistantDescendant(shell)
			next = time.Now().Add(500 * time.Millisecond)
		}
		return active
	}
}

func hasAssistantDescendant(shell uint32) bool {
	snapshot, err := windows.CreateToolhelp32Snapshot(windows.TH32CS_SNAPPROCESS, 0)
	if err != nil {
		return false
	}
	defer windows.CloseHandle(snapshot)
	parents := make(map[uint32]uint32)
	var candidates []uint32
	var entry windows.ProcessEntry32
	entry.Size = uint32(unsafe.Sizeof(entry))
	for err = windows.Process32First(snapshot, &entry); err == nil; err = windows.Process32Next(snapshot, &entry) {
		parents[entry.ProcessID] = entry.ParentProcessID
		name := windows.UTF16ToString(entry.ExeFile[:])
		if strings.EqualFold(name, "claude.exe") || strings.EqualFold(name, "codex.exe") {
			candidates = append(candidates, entry.ParentProcessID)
		}
	}
	for _, pid := range candidates {
		// Reused process IDs can form a cycle in the snapshot.
		for steps := 0; pid != 0 && steps < len(parents); steps++ {
			if pid == shell {
				return true
			}
			pid = parents[pid]
		}
	}
	return false
}
