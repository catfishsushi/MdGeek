package main

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

func TestChatAgents(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("PATH", dir)
	t.Setenv("HOME", dir)
	a := &App{ctx: t.Context()}
	install := func(name, script string) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(dir, name), []byte("#!/bin/sh\n"+script), 0700); err != nil {
			t.Fatal(err)
		}
	}
	if !slices.Equal(a.ChatAgents(), []string{"Ollama"}) {
		t.Fatal("found unexpected agents")
	}
	install("claude", `case "$*" in *--restricted*--tools*--strict-mcp-config*) /bin/cat ;; *) exit 1 ;; esac`)
	if !slices.Equal(a.ChatAgents(), []string{"Ollama", "Claude"}) {
		t.Fatal("expected only Claude")
	}
	t.Setenv("CODEX_API_KEY", "test")
	t.Setenv("OPENAI_API_KEY", "test")
	install("codex", `test -z "$CODEX_API_KEY$OPENAI_API_KEY" || exit 1
case "$*" in *forced_login_method*chatgpt*--sandbox\ read-only*--disable\ shell_tool*) /bin/cat ;; *) exit 1 ;; esac`)
	if !slices.Equal(a.ChatAgents(), []string{"Ollama", "Claude", "Codex"}) {
		t.Fatal("expected both agents")
	}
	for _, agent := range a.ChatAgents()[1:] {
		answer, err := a.AskChat("1", agent, "", "sql", "select 42", "previous turn", "What does this do?")
		if err != nil || !strings.Contains(answer, "select 42") || !strings.Contains(answer, "previous turn") || !strings.Contains(answer, "What does this do?") {
			t.Fatalf("%s did not receive context: %s, %v", agent, answer, err)
		}
	}
	if _, err := a.AskChat("1", "/bin/sh", "", "sql", "", "", "test"); err == nil {
		t.Fatal("unexpected executable accepted")
	}
	if _, err := a.AskChat("1", "Claude", "", "markdown", strings.Repeat("a", 160001), "", "test"); err == nil {
		t.Fatal("oversized page accepted")
	}
	install("claude", "echo private-page >&2; exit 1")
	if _, err := a.AskChat("1", "Claude", "", "html", "", "", "test"); err == nil || strings.Contains(err.Error(), "private-page") {
		t.Fatal("agent failure was not handled safely")
	}

	install("codex", "touchfile=$HOME/started; echo ready > \"$touchfile\"; /bin/sleep 10")
	done := make(chan error, 1)
	go func() {
		_, err := a.AskChat("2", "Codex", "", "html", "", "", "test")
		done <- err
	}()
	deadline := time.Now().Add(3 * time.Second)
	for {
		if _, err := os.Stat(filepath.Join(dir, "started")); err == nil {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("agent did not start")
		}
		time.Sleep(10 * time.Millisecond)
	}
	a.CancelChat("2")
	select {
	case err := <-done:
		if err == nil || err.Error() != "stopped" {
			t.Fatalf("unexpected cancellation: %v", err)
		}
	case <-time.After(time.Second):
		t.Fatal("agent did not stop")
	}
}
