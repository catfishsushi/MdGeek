package main

import (
	_ "embed"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"github.com/creack/pty"
	"golang.org/x/sys/unix"
)

//go:embed terminal_bashrc.sh
var terminalBashRC string

func startTerminal(dir string, cols, rows uint16, resume string) (*terminalSession, error) {
	shell := os.Getenv("SHELL")
	if shell == "" {
		shell = "/bin/bash"
	}
	cmd := exec.Command(shell)
	if info, err := os.Stat(dir); err == nil && info.IsDir() {
		cmd.Dir = dir
	} else {
		cmd.Dir, _ = os.UserHomeDir()
		resume = ""
	}
	if filepath.Base(shell) == "bash" {
		// Pass the startup script to Bash without changing the user's shell files.
		startup, writer, err := os.Pipe()
		if err != nil {
			return nil, err
		}
		defer startup.Close()
		_, err = writer.WriteString(terminalBashRC + resumeCommand(resume))
		_ = writer.Close()
		if err != nil {
			return nil, err
		}
		cmd.Args = append(cmd.Args, "--rcfile", "/dev/fd/3")
		cmd.ExtraFiles = []*os.File{startup}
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
	foreground := func() (int, string) {
		var group int
		err := control(func(fd int) error {
			var err error
			group, err = unix.IoctlGetInt(fd, unix.TIOCGPGRP)
			return err
		})
		if err != nil || group <= 0 || group == cmd.Process.Pid {
			return 0, ""
		}
		return group, assistantProcess(group)
	}
	return &terminalSession{
		ReadWriteCloser: tty,
		resize:          resize,
		stop:            func() { _ = cmd.Process.Kill() },
		wait:            func() { _ = cmd.Wait() },
		assistantActive: func() bool {
			_, tool := foreground()
			return tool != ""
		},
		conversation: func(title string) Conversation {
			pid, tool := foreground()
			return assistantConversation(pid, tool, title)
		},
		output: make(chan []byte, 8),
		done:   make(chan struct{}),
	}, nil
}

func assistantProcess(pid int) string {
	command, err := os.ReadFile("/proc/" + strconv.Itoa(pid) + "/cmdline")
	if err != nil {
		return ""
	}
	program, rest, _ := strings.Cut(string(command), "\x00")
	name := filepath.Base(program)
	if name == "node" || name == "nodejs" {
		script, _, _ := strings.Cut(rest, "\x00")
		if strings.HasSuffix(script, "/@anthropic-ai/claude-code/cli.js") {
			return "claude"
		}
		name = strings.TrimSuffix(filepath.Base(script), ".js")
	}
	if name == "codex" || name == "claude" {
		return name
	}
	return ""
}

var sessionUUID = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)

// Bash normally enables job control after reading its startup file. Enable it
// before resuming so the assistant gets its own foreground process group.
func resumeCommand(resume string) string {
	tool, id, _ := strings.Cut(resume, ":")
	if !sessionUUID.MatchString(id) {
		return ""
	}
	switch tool {
	case "codex":
		return "\nset -m\ncodex resume " + id + "\n"
	case "claude":
		return "\nset -m\nclaude --resume " + id + "\n"
	}
	return ""
}

func assistantConversation(pid int, tool, title string) Conversation {
	home, err := os.UserHomeDir()
	if err != nil {
		return Conversation{}
	}
	switch tool {
	case "claude":
		root := os.Getenv("CLAUDE_CONFIG_DIR")
		if root == "" {
			root = filepath.Join(home, ".claude")
		}
		data, err := os.ReadFile(filepath.Join(root, "sessions", strconv.Itoa(pid)+".json"))
		var record struct {
			PID       int
			SessionID string
			Cwd       string
		}
		if err == nil && json.Unmarshal(data, &record) == nil && record.PID == pid &&
			sessionUUID.MatchString(record.SessionID) && filepath.IsAbs(record.Cwd) {
			return Conversation{"claude:" + record.SessionID, record.Cwd}
		}
	case "codex":
		root := os.Getenv("CODEX_HOME")
		if root == "" {
			root = filepath.Join(home, ".codex")
		}
		id := codexThread(filepath.Join(root, "thread-writer-locks"), title)
		if id != "" {
			if dir, err := os.Readlink("/proc/" + strconv.Itoa(pid) + "/cwd"); err == nil {
				return Conversation{"codex:" + id, dir}
			}
		}
	}
	return Conversation{}
}

// Codex shortens long titles. Only accept a unique match among open threads.
func codexThread(dir, title string) string {
	prefix := strings.TrimSuffix(title, "...")
	if len(prefix) < 28 || len(prefix) > 36 || (prefix == title && len(title) != 36) {
		return ""
	}
	files, err := os.ReadDir(dir)
	if err != nil {
		return ""
	}
	found := ""
	for _, file := range files {
		id, ok := strings.CutSuffix(file.Name(), ".lock")
		if ok && strings.HasPrefix(id, prefix) && sessionUUID.MatchString(id) {
			if found != "" {
				return ""
			}
			found = id
		}
	}
	return found
}
