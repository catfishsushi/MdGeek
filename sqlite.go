package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	"github.com/ncruces/go-sqlite3"
	"github.com/wailsapp/wails/v2/pkg/runtime"
)

func (a *App) PickSQLite() (string, error) {
	path, err := runtime.OpenFileDialog(a.ctx, runtime.OpenDialogOptions{
		Title: "Open a SQLite database read-only",
		Filters: []runtime.FileFilter{
			{DisplayName: "SQLite databases", Pattern: "*.db;*.sqlite;*.sqlite3;*.db3"},
			{DisplayName: "All files", Pattern: "*"},
		},
	})
	if path == "" || err != nil {
		return "", err
	}
	db, err := openSQLite(path)
	if err != nil {
		return "", err
	}
	defer db.Close()
	// Opening alone doesn't check whether the file contains a SQLite database.
	if err := db.Exec("SELECT 1 FROM sqlite_schema LIMIT 1"); err != nil {
		return "", err
	}
	return path, nil
}

func openSQLite(path string) (*sqlite3.Conn, error) {
	if path == "" {
		// An empty scratch database lets users try expressions without a file.
		return sqlite3.Open(":memory:")
	}
	if !filepath.IsAbs(path) {
		return nil, errors.New("choose a local SQLite database file")
	}
	info, err := os.Stat(path)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() {
		return nil, errors.New("choose a regular SQLite database file")
	}
	return sqlite3.OpenFlags(path, sqlite3.OPEN_READONLY)
}

func (a *App) RunSQLite(id, path, query string) (QueryResult, error) {
	return a.runQuery(id, query, func(ctx context.Context) (QueryResult, error) {
		return selectSQLite(ctx, path, query)
	})
}

// Skip comments only at statement boundaries. SQLite parses the SQL itself,
// including quoted text, common table expressions and embedded semicolons.
func skipComments(s string) string {
	for {
		s = strings.TrimSpace(s)
		switch {
		case strings.HasPrefix(s, "--"):
			_, s, _ = strings.Cut(s, "\n")
		case strings.HasPrefix(s, "/*"):
			_, s, _ = strings.Cut(s, "*/")
		default:
			return s
		}
	}
}

var selectStart = regexp.MustCompile(`(?i)^(SELECT|WITH)\b`)
var errSelectOnly = errors.New("run one SELECT statement at a time")

func selectSQLite(ctx context.Context, path, query string) (QueryResult, error) {
	var result QueryResult
	db, err := openSQLite(path)
	if err != nil {
		return result, err
	}
	defer db.Close()
	db.SetInterrupt(ctx)
	db.Limit(sqlite3.LIMIT_LENGTH, maxResultBytes)
	if err := db.Exec("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON"); err != nil {
		return result, err
	}

	// Check the operations SQLite actually compiled, including those inside WITH.
	// Reject ATTACH, PRAGMA, transactions and writes even in the scratch database.
	err = db.SetAuthorizer(func(action sqlite3.AuthorizerActionCode, _, function, _, _ string) sqlite3.AuthorizerReturnCode {
		switch action {
		case sqlite3.AUTH_SELECT, sqlite3.AUTH_READ, sqlite3.AUTH_RECURSIVE:
			return sqlite3.AUTH_OK
		case sqlite3.AUTH_FUNCTION:
			if !strings.EqualFold(function, "load_extension") {
				return sqlite3.AUTH_OK
			}
		}
		return sqlite3.AUTH_DENY
	})
	if err != nil {
		return result, err
	}

	stmt, tail, err := db.Prepare(query)
	if errors.Is(err, sqlite3.AUTH) {
		return result, errSelectOnly
	}
	if err != nil {
		var syntax *sqlite3.Error
		if errors.As(err, &syntax) && syntax.SQL() != "" && strings.HasSuffix(query, syntax.SQL()) {
			before := strings.TrimSuffix(query, syntax.SQL())
			return result, fmt.Errorf("line %d: %w", 1+strings.Count(before, "\n"), err)
		}
		return result, err
	}
	if stmt == nil {
		return result, errSelectOnly
	}
	defer stmt.Close()
	if !selectStart.MatchString(skipComments(query)) || !stmt.ReadOnly() || stmt.ColumnCount() == 0 || skipComments(tail) != "" {
		return result, errSelectOnly
	}
	if stmt.BindCount() > 0 {
		return result, errors.New("replace query parameters with values before running")
	}
	return readSQLiteRows(stmt)
}

func readSQLiteRows(stmt *sqlite3.Stmt) (QueryResult, error) {
	n := stmt.ColumnCount()
	columns := make([]string, n)
	for i := range n {
		columns[i] = stmt.ColumnName(i)
	}
	grid := newGrid(columns)
	for stmt.Step() {
		if grid.full() {
			break
		}
		row := make([]*string, n)
		for i := range n {
			var value string
			switch stmt.ColumnType(i) {
			case sqlite3.NULL:
				continue
			case sqlite3.BLOB:
				value = fmt.Sprintf("[BLOB, %d bytes]", len(stmt.ColumnRawBlob(i)))
			case sqlite3.FLOAT:
				value = fmt.Sprint(stmt.ColumnFloat(i))
			default:
				value = stmt.ColumnText(i)
			}
			if !grid.put(row, i, value) {
				return grid.QueryResult, nil
			}
		}
		grid.Rows = append(grid.Rows, row)
	}
	return grid.QueryResult, stmt.Err()
}
