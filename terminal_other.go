//go:build !linux && !windows

package main

import "errors"

func startTerminal(string, uint16, uint16, string) (*terminalSession, error) {
	return nil, errors.New("the terminal is available on Linux and Windows")
}
