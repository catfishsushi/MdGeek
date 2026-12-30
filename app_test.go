package main

import "testing"

func TestNewFileOptions(t *testing.T) {
	for _, tc := range []struct {
		kind, filename string
		patterns       []string
	}{
		{"md", "Untitled.md", []string{"*.md;*.markdown"}},
		{"html", "Untitled.html", []string{"*.html;*.htm"}},
		{"", "Untitled.md", []string{"*.md;*.markdown", "*.html;*.htm"}},
	} {
		opts, err := newFileOptions(tc.kind)
		if err != nil || opts.DefaultFilename != tc.filename || len(opts.Filters) != len(tc.patterns) {
			t.Fatalf("unexpected save options for %q: %+v, %v", tc.kind, opts, err)
		}
		for i, pattern := range tc.patterns {
			if opts.Filters[i].Pattern != pattern {
				t.Errorf("wrong filter for %q: %s", tc.kind, opts.Filters[i].Pattern)
			}
		}
	}
	if _, err := newFileOptions("exe"); err == nil {
		t.Error("accepted unsupported file type")
	}
}
