package main

import (
	"os"
	"path/filepath"
	"slices"
	"testing"
)

func TestRuleFiles(t *testing.T) {
	home := t.TempDir()
	write := func(name string) string {
		t.Helper()
		path := filepath.Join(home, name)
		if err := os.MkdirAll(filepath.Dir(path), 0755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, nil, 0600); err != nil {
			t.Fatal(err)
		}
		return path
	}
	want := []string{
		write("AGENTS.md"), write(".codex/AGENTS.override.md"), write(".claude/CLAUDE.md"),
		write("dev/a/CLAUDE.md"), write("dev/b/CLAUDE.md"), write("dev/a/.claude/rules/web/ui.md"),
		write("dev/a/.agents/rules/test.md"), write("dev/b/claude.local.md"),
	}
	for _, name := range []string{"dev/a/.git/AGENTS.md", "dev/a/node_modules/pkg/CLAUDE.md",
		"dev/a/README.md", ".claude/projects/a/CLAUDE.md", ".claude/settings.json",
		"dev/a/.claude/rules/test.json", "dev/a/CLAUDE.md.bak", "dev/a/rules/test.md"} {
		write(name)
	}
	extra := write("Documents/project/AGENTS.md")
	if err := os.Symlink(extra, filepath.Join(home, "dev", "AGENTS.md")); err != nil {
		t.Log(err)
	}
	check := func(folders []string, skipped int) {
		t.Helper()
		result := findRuleFiles(home, folders)
		var paths []string
		for _, file := range result.Files {
			paths = append(paths, file.Path)
		}
		slices.Sort(want)
		if !slices.Equal(paths, want) || result.Skipped != skipped {
			t.Fatalf("got %+v, want %v and %d skipped", result, want, skipped)
		}
	}
	check(nil, 0)
	want = append(want, extra, write("dev/new/AGENTS.md"))
	check([]string{filepath.Join(home, "dev/a"), filepath.Dir(extra), filepath.Join(home, "gone")}, 1)
	check([]string{home}, 0)
}
