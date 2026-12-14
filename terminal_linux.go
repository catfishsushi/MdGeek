package main

import (
	_ "embed"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"strings"

	"github.com/creack/pty"
	"golang.org/x/sys/unix"
)

//go:embed terminal_bashrc.sh
var terminalBashRC string

func startTerminal(dir string, cols, rows uint16) (*terminalSession, error) {
	shell := os.Getenv("SHELL")
	if shell == "" {
		shell = "/bin/bash"
	}
	cmd := exec.Command(shell)
	if filepath.Base(shell) == "bash" {
		// Pass the startup script to Bash without changing the user's shell files.
		startup, writer, err := os.Pipe()
		if err != nil {
			return nil, err
		}
		defer startup.Close()
		_, err = writer.WriteString(terminalBashRC)
		_ = writer.Close()
		if err != nil {
			return nil, err
		}
		cmd.Args = append(cmd.Args, "--rcfile", "/dev/fd/3")
		cmd.ExtraFiles = []*os.File{startup}
	}
	if info, err := os.Stat(dir); err == nil && info.IsDir() {
		cmd.Dir = dir
	} else {
		cmd.Dir, _ = os.UserHomeDir()
	}
	cmd.Env = slices.DeleteFunc(os.Environ(), func(value string) bool {
		return strings.HasPrefix(value, "TERM=")
	})
	cmd.Env = append(cmd.Env, "TERM=xterm-256color")
	tty, err := pty.StartWithSize(cmd, &pty.Winsize{Cols: cols, Rows: rows})
	if err != nil {
		return nil, err
	}
	// The PTY library uses File.Fd while setting up the terminal, which puts it in
	// blocking mode. Restore nonblocking I/O so closing a tab interrupts pending reads.
	conn, err := tty.SyscallConn()
	if err != nil {
		_ = tty.Close()
		_ = cmd.Process.Kill()
		_ = cmd.Wait()
		return nil, err
	}
	control := func(use func(fd int) error) error {
		var callErr error
		if err := conn.Control(func(fd uintptr) { callErr = use(int(fd)) }); err != nil {
			return err
		}
		return callErr
	}
	resize := func(cols, rows uint16) error {
		return control(func(fd int) error {
			return unix.IoctlSetWinsize(fd, unix.TIOCSWINSZ, &unix.Winsize{Col: cols, Row: rows})
		})
	}
	if err = control(func(fd int) error { return unix.SetNonblock(fd, true) }); err == nil {
		err = resize(cols, rows)
	}
	if err != nil {
		_ = tty.Close()
		_ = cmd.Process.Kill()
		_ = cmd.Wait()
		return nil, err
	}
	return &terminalSession{
		ReadWriteCloser: tty,
		resize:          resize,
		stop:            func() { _ = cmd.Process.Kill() },
		wait:            func() { _ = cmd.Wait() },
		assistantActive: func() bool {
			var group int
			err := control(func(fd int) error {
				var err error
				group, err = unix.IoctlGetInt(fd, unix.TIOCGPGRP)
				return err
			})
			return err == nil && group > 0 && group != cmd.Process.Pid && isAssistantProcess(group)
		},
		output: make(chan []byte, 8),
		done:   make(chan struct{}),
	}, nil
}

func isAssistantProcess(pid int) bool {
	command, err := os.ReadFile("/proc/" + strconv.Itoa(pid) + "/cmdline")
	if err != nil {
		return false
	}
	program, rest, _ := strings.Cut(string(command), "\x00")
	switch filepath.Base(program) {
	case "codex", "claude":
		return true
	case "node", "nodejs":
		// The npm launchers run as Node scripts.
		script, _, _ := strings.Cut(rest, "\x00")
		switch filepath.Base(script) {
		case "codex", "codex.js", "claude", "claude.js":
			return true
		}
		return strings.HasSuffix(script, "/@anthropic-ai/claude-code/cli.js")
	}
	return false
}
