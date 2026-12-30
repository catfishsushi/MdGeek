package main

import (
	"os/exec"
	"syscall"
)

func configureChatProcess(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
}
