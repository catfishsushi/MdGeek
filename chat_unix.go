//go:build !windows

package main

import (
	"os/exec"
	"syscall"
)

func configureChatProcess(cmd *exec.Cmd) {
	// npm launchers can start a second process. Stop both on cancellation.
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	cmd.Cancel = func() error { return syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL) }
}
