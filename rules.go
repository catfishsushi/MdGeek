package main

import (
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"strings"
)

type RuleFiles struct {
	Files   []Entry `json:"files"`
	Skipped int     `json:"skipped"`
}

// ListRuleFiles searches only when the user opens or refreshes AI Rules.
func (a *App) ListRuleFiles(folders []string) (RuleFiles, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return RuleFiles{}, err
	}
	return findRuleFiles(home, folders), nil
}

func findRuleFiles(home string, folders []string) RuleFiles {
	result := RuleFiles{Files: []Entry{}}
	seen := make(map[string]bool)
	searchHome := slices.Contains(folders, home)
	for _, root := range append([]string{home}, folders...) {
		if !filepath.IsAbs(root) {
			continue
		}
		root = filepath.Clean(root)
		filepath.WalkDir(root, func(path string, entry fs.DirEntry, err error) error {
			if err != nil {
				result.Skipped++
				return nil
			}
			name := strings.ToLower(entry.Name())
			if entry.IsDir() {
				if seen[path] {
					return filepath.SkipDir
				}
				if path != root {
					if !searchHome && filepath.Dir(path) == home && name != "dev" && !isRuleTool(path) {
						return filepath.SkipDir
					}
					switch name {
					case ".claude", ".agents", ".codex":
					case "node_modules", "vendor", "__pycache__", "appdata":
						return filepath.SkipDir
					default:
						if strings.HasPrefix(name, ".") {
							return filepath.SkipDir
						}
					}
					// Avoid histories, plugins and skills under the tools' settings folders.
					if isRuleTool(filepath.Dir(path)) && name != "rules" {
						return filepath.SkipDir
					}
					if path == filepath.Join(home, "go", "pkg") {
						return filepath.SkipDir
					}
				}
				seen[path] = true
				return nil
			}
			// Saving through a symbolic link would replace the link.
			if !entry.Type().IsRegular() || seen[path] {
				return nil
			}
			switch name {
			case "claude.md", "claude.local.md", "agents.md", "agents.override.md", ".claude.md", ".agents.md":
			default:
				if !strings.HasSuffix(name, ".md") || !inRuleDirectory(filepath.Dir(path)) {
					return nil
				}
			}
			seen[path] = true
			result.Files = append(result.Files, Entry{Name: entry.Name(), Path: path})
			return nil
		})
	}
	sort.Slice(result.Files, func(i, j int) bool {
		return result.Files[i].Path < result.Files[j].Path
	})
	return result
}

func isRuleTool(dir string) bool {
	switch strings.ToLower(filepath.Base(dir)) {
	case ".claude", ".agents", ".codex":
		return true
	}
	return false
}

func inRuleDirectory(dir string) bool {
	for parent := filepath.Dir(dir); parent != dir; parent = filepath.Dir(dir) {
		if strings.EqualFold(filepath.Base(dir), "rules") && isRuleTool(parent) {
			return true
		}
		dir = parent
	}
	return false
}
