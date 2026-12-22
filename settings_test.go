package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestDefaultFolder(t *testing.T) {
	config := t.TempDir()
	t.Setenv("XDG_CONFIG_HOME", config)
	t.Setenv("APPDATA", config)
	t.Setenv("HOME", config)
	app := &App{}
	folder := t.TempDir()
	if err := app.SetSetting("theme", "dark"); err != nil {
		t.Fatal(err)
	}
	if err := app.SetSetting("defaultFolder", folder); err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(folder, "note.md")
	if err := os.WriteFile(file, nil, 0600); err != nil {
		t.Fatal(err)
	}
	for _, invalid := range []string{".", file, filepath.Join(folder, "missing")} {
		if err := app.SetSetting("defaultFolder", invalid); err == nil {
			t.Errorf("accepted invalid folder %q", invalid)
		}
	}
	restarted := &App{}
	if got := restarted.GetSetting("defaultFolder"); got != folder {
		t.Fatalf("saved folder = %q, want %q", got, folder)
	}
	if err := restarted.SetSetting("defaultFolder", ""); err != nil {
		t.Fatal(err)
	}
	if restarted.GetSetting("defaultFolder") != "" || restarted.GetSetting("theme") != "dark" {
		t.Fatal("clearing the folder should preserve the theme")
	}
}
