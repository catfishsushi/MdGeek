//go:build !linux

package main

import "errors"

func startTerminal(string, uint16, uint16) (*terminalSession, error) {
	return nil, errors.New("the terminal is available on Linux")
}
