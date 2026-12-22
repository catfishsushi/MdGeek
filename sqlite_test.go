package main

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/ncruces/go-sqlite3"
)

func sampleSQLite(t *testing.T) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "albums #1 &.db")
	db, err := sqlite3.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if err := db.Exec("CREATE TABLE albums(title TEXT); INSERT INTO albums VALUES ('one'), ('two')"); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestSQLiteResults(t *testing.T) {
	result, err := selectSQLite(t.Context(), sampleSQLite(t), `-- comment
		WITH titles AS (SELECT * FROM albums)
		SELECT title AS x, 9223372036854775807 AS x, NULL, '', x'00ff', ';' FROM titles ORDER BY title; /* done */`)
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Rows) != 2 || result.Truncated || !slices.Equal(result.Columns[:2], []string{"x", "x"}) {
		t.Fatalf("unexpected result %+v", result)
	}
	row := result.Rows[0]
	if *row[0] != "one" || *row[1] != "9223372036854775807" || row[2] != nil || *row[3] != "" || *row[4] != "[BLOB, 2 bytes]" || *row[5] != ";" {
		t.Fatal("incorrect cell values")
	}
	empty, err := selectSQLite(t.Context(), "", "SELECT 1 AS value WHERE 0")
	if err != nil || len(empty.Columns) != 1 || empty.Rows == nil || len(empty.Rows) != 0 {
		t.Fatalf("expected headings and no rows, got %+v, %v", empty, err)
	}
}

func TestSQLiteSelectOnly(t *testing.T) {
	path := sampleSQLite(t)
	for _, query := range []string{
		"DELETE FROM albums", "WITH x AS (SELECT 1) UPDATE albums SET title='x' RETURNING *",
		"SELECT 1; DELETE FROM albums", "SELECT 1; -- hi\nSELECT 2",
		"/* comment */ PRAGMA query_only=OFF", "ATTACH ':memory:' AS second", "BEGIN",
		"CREATE TEMP TABLE temp1 AS SELECT 1", "DROP TABLE albums", "INSERT INTO albums VALUES ('three')",
		"EXPLAIN SELECT 1", "VALUES (1)", "-- only a comment",
	} {
		if _, err := selectSQLite(t.Context(), path, query); !errors.Is(err, errSelectOnly) {
			t.Errorf("%s: expected SELECT-only rejection, got %v", query, err)
		}
	}
	if _, err := selectSQLite(t.Context(), path, "SELECT load_extension('invalid')"); err == nil {
		t.Fatal("extension loading allowed")
	}
	result, err := selectSQLite(t.Context(), path, "SELECT count(*) FROM albums")
	if err != nil || *result.Rows[0][0] != "2" {
		t.Fatalf("table changed: %v", err)
	}
	missing := filepath.Join(t.TempDir(), "missing.db")
	if _, err := selectSQLite(t.Context(), missing, "SELECT 1"); err == nil {
		t.Fatal("opened missing file")
	}
	if _, err := os.Stat(missing); !os.IsNotExist(err) {
		t.Fatal("created missing file")
	}
}

func TestSQLiteErrorsAndLimits(t *testing.T) {
	if _, err := selectSQLite(t.Context(), "", "SELECT 1,\nFROM tbl"); err == nil || !strings.Contains(err.Error(), "line 2") {
		t.Fatalf("missing error line: %v", err)
	}
	if _, err := selectSQLite(t.Context(), "", "SELECT abs(-9223372036854775808)"); err == nil {
		t.Fatal("missed error while reading rows")
	}
	for _, tc := range []struct {
		query string
		rows  int
	}{
		{"WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n) SELECT * FROM n", maxRows},
		{"SELECT printf('%3000000s', '') UNION ALL SELECT printf('%3000000s', '')", 1},
	} {
		result, err := selectSQLite(t.Context(), "", tc.query)
		if err != nil || len(result.Rows) != tc.rows || !result.Truncated {
			t.Errorf("got %d rows, truncated %t, error %v", len(result.Rows), result.Truncated, err)
		}
	}
}

func TestCancelSQLite(t *testing.T) {
	app := &App{ctx: t.Context()}
	done := make(chan error, 1)
	go func() {
		_, err := app.RunSQLite("long", "", "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n) SELECT sum(i) FROM n")
		done <- err
	}()
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	for {
		select {
		case err := <-done:
			if err == nil || err.Error() != "query cancelled" {
				t.Fatalf("unexpected error: %v", err)
			}
			if _, ok := app.queries.Load("long"); ok {
				t.Fatal("cancelled query still registered")
			}
			return
		case <-ctx.Done():
			t.Fatal("query did not stop")
		case <-time.After(20 * time.Millisecond):
			app.CancelQuery("long")
		}
	}
}

func TestSQLiteFileOpenedReadOnly(t *testing.T) {
	db, err := openSQLite(sampleSQLite(t))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	// Attempt a real write against the temporary file before installing the authorizer.
	if err := db.Exec("DELETE FROM albums"); !errors.Is(err, sqlite3.READONLY) {
		t.Fatalf("expected SQLite to reject writes to the file, got %v", err)
	}
}

func TestSQLiteTabDefaults(t *testing.T) {
	app := &App{ctx: t.Context()}
	result, err := app.RunSQLite("example", "", "SELECT sqlite_version() AS version, 6 * 7 AS answer, NULL AS missing;")
	if err != nil || len(result.Rows) != 1 || *result.Rows[0][1] != "42" || result.Rows[0][2] != nil {
		t.Fatalf("unexpected example result: %+v, %v", result, err)
	}
	result, err = app.RunSQLite("tables", sampleSQLite(t), "SELECT name, type FROM sqlite_schema WHERE type IN ('table', 'view') ORDER BY name;")
	if err != nil || len(result.Rows) != 1 || *result.Rows[0][0] != "albums" {
		t.Fatalf("unexpected schema result: %+v, %v", result, err)
	}
}
