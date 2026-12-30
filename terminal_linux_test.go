package main

import (
	"encoding/base64"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestTerminalSessions(t *testing.T) {
	t.Setenv("SHELL", "/bin/bash")
	t.Setenv("PS1", "")
	t.Setenv("HOME", t.TempDir())
	a := NewApp()
	t.Cleanup(a.closeTerminals)

	dir := t.TempDir()
	project := filepath.Join(dir, "MdGeek", "Project Notes")
	for _, folder := range []string{project, filepath.Join(dir, "Case"), filepath.Join(dir, "CASE")} {
		if err := os.MkdirAll(folder, 0700); err != nil {
			t.Fatal(err)
		}
	}
	first, err := a.StartTerminal(dir, 80, 24, "")
	if err != nil {
		t.Fatal(err)
	}
	second, err := a.StartTerminal(os.Getenv("HOME"), 80, 24, "")
	if err != nil {
		t.Fatal(err)
	}
	if err := a.ResizeTerminal(first, 100, 32); err != nil {
		t.Fatal(err)
	}
	send := func(id int, text string) {
		t.Helper()
		if err := a.WriteTerminal(id, base64.StdEncoding.EncodeToString([]byte(text))); err != nil {
			t.Fatal(err)
		}
	}
	send(first, "export MDGEEK_TEST=first; printf '%s\\n' \"$MDGEEK_TEST\"; pwd; stty size; cd 'mdgeek/project notes' && pwd; cd -; cd case 2>/dev/null || echo 'ambiguous path rejected'; cd Case && pwd; exit\n")
	waitFor := func(id int, expected ...string) {
		t.Helper()
		deadline := time.Now().Add(5 * time.Second)
		var output strings.Builder
		for time.Now().Before(deadline) {
			result := a.ReadTerminal(id)
			bytes, err := base64.StdEncoding.DecodeString(result.Data)
			if err != nil {
				t.Fatal(err)
			}
			output.Write(bytes)
			if result.Exited {
				for _, want := range expected {
					if !strings.Contains(output.String(), "\r"+want+"\r\n") &&
						!strings.Contains(output.String(), "\r\n"+want+"\r\n") {
						t.Fatalf("expected shell output %q, got %q", want, output.String())
					}
				}
				return
			}
			time.Sleep(10 * time.Millisecond)
		}
		t.Fatalf("shell did not exit, output %q", output.String())
	}
	waitFor(first, "first", dir, "32 100", project, "ambiguous path rejected", filepath.Join(dir, "Case"))
	send(second, "printf '%s\\n' \"${MDGEEK_TEST:-independent}\"; exit\n")
	waitFor(second, "independent")

	idle, err := a.StartTerminal(dir, 80, 24, "")
	if err != nil {
		t.Fatal(err)
	}
	session := a.terminal(idle)
	a.CloseTerminal(idle)
	deadline := time.After(2 * time.Second)
	for {
		select {
		case _, open := <-session.output:
			if !open {
				return
			}
		case <-deadline:
			t.Fatal("closing a terminal left the output reader waiting")
		}
	}
}

func TestTerminalDetectsForegroundAssistant(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("SHELL", "/bin/bash")
	t.Setenv("HOME", dir)
	t.Setenv("PATH", dir+":"+os.Getenv("PATH"))
	for _, name := range []string{"codex", "claude"} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(`#!/bin/bash
exec -a "${0##*/}" sleep 30
`), 0700); err != nil {
			t.Fatal(err)
		}
	}
	a := NewApp()
	t.Cleanup(a.closeTerminals)
	id, err := a.StartTerminal(dir, 80, 24, "")
	if err != nil {
		t.Fatal(err)
	}
	send := func(input string) {
		t.Helper()
		if err := a.WriteTerminal(id, base64.StdEncoding.EncodeToString([]byte(input))); err != nil {
			t.Fatal(err)
		}
	}
	waitForColor := func(active bool) {
		t.Helper()
		deadline := time.Now().Add(5 * time.Second)
		for time.Now().Before(deadline) {
			if a.ReadTerminal(id).AssistantActive == active {
				return
			}
			time.Sleep(10 * time.Millisecond)
		}
		t.Fatalf("foreground assistant state did not become %t", active)
	}
	for _, name := range []string{"codex", "claude"} {
		send(name + " 30\n")
		waitForColor(true)
		send("\x03")
		waitForColor(false)
	}
}

func TestResumeTerminalConversation(t *testing.T) {
	const uuid = "01a2bb48-2fc6-7e30-914a-71eb36623d73"
	dir := t.TempDir()
	t.Setenv("SHELL", "/bin/bash")
	t.Setenv("HOME", dir)
	t.Setenv("CODEX_HOME", dir)
	t.Setenv("CLAUDE_CONFIG_DIR", dir)
	t.Setenv("PATH", dir+":"+os.Getenv("PATH"))
	for _, folder := range []string{"sessions", "thread-writer-locks"} {
		if err := os.Mkdir(filepath.Join(dir, folder), 0700); err != nil {
			t.Fatal(err)
		}
	}
	a := NewApp()
	t.Cleanup(a.closeTerminals)
	for _, tool := range []string{"codex", "claude"} {
		script := `#!/bin/bash
case "${0##*/}" in
codex)
    [[ $1 == -c && $2 == 'tui.terminal_title=["thread-id"]' && $3 == resume ]] || exit 1
    touch "thread-writer-locks/$4.lock" ;;
claude)
    [[ $1 == --resume ]] || exit 1
    printf '{"pid":%s,"sessionId":"%s","cwd":"%s"}' "$$" "$2" "$PWD" > "sessions/$$.json" ;;
esac
exec -a "${0##*/}" sleep 30
`
		if err := os.WriteFile(filepath.Join(dir, tool), []byte(script), 0700); err != nil {
			t.Fatal(err)
		}
		want := Conversation{tool + ":" + uuid, dir}
		id, err := a.StartTerminal(dir, 80, 24, want.Resume)
		if err != nil {
			t.Fatal(err)
		}
		deadline := time.Now().Add(4 * time.Second)
		for a.TerminalConversation(id, uuid[:29]+"...") != want {
			if time.Now().After(deadline) {
				t.Fatalf("could not identify resumed %s", tool)
			}
			time.Sleep(10 * time.Millisecond)
		}
		a.CloseTerminal(id)
	}
	locks := filepath.Join(dir, "thread-writer-locks")
	if err := os.WriteFile(filepath.Join(locks, uuid[:35]+"4.lock"), nil, 0600); err != nil {
		t.Fatal(err)
	}
	if codexThread(locks, uuid[:29]+"...") != "" {
		t.Fatal("ambiguous title matched")
	}
	for _, invalid := range []string{"bash:" + uuid, "claude:" + uuid + "; echo unsafe", "codex:--last"} {
		if resumeCommand(invalid) != "" {
			t.Fatal("accepted unsafe command")
		}
	}
}
