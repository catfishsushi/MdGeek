package main

import (
	"context"
	"errors"
	"strings"
	"time"
)

const (
	maxRows        = 1000
	maxCells       = 50000
	maxResultBytes = 4 << 20
	queryTimeout   = 30 * time.Second
)

// Columns stay in order even when two have the same name. A nil cell is SQL NULL.
// Text preserves large integers across the JavaScript boundary.
type QueryResult struct {
	Columns   []string    `json:"columns"`
	Rows      [][]*string `json:"rows"`
	Truncated bool        `json:"truncated"`
}

func (a *App) CancelQuery(id string) {
	if cancel, ok := a.queries.Load(id); ok {
		cancel.(context.CancelFunc)()
	}
}

func (a *App) runQuery(id, query string, run func(context.Context) (QueryResult, error)) (QueryResult, error) {
	if len(query) > 1<<20 || strings.ContainsRune(query, 0) {
		return QueryResult{}, errors.New("SQL must be at most 1 MiB and contain no null characters")
	}
	ctx, cancel := context.WithTimeout(a.ctx, queryTimeout)
	defer cancel()
	if _, exists := a.queries.LoadOrStore(id, cancel); exists {
		return QueryResult{}, errors.New("this query is already running")
	}
	defer a.queries.Delete(id)

	result, err := run(ctx)
	switch ctx.Err() {
	case context.Canceled:
		return QueryResult{}, errors.New("query cancelled")
	case context.DeadlineExceeded:
		return QueryResult{}, errors.New("query timed out after 30 seconds")
	}
	return result, err
}

// Keep both database engines within the same limits before sending results to the editor.
type queryGrid struct {
	QueryResult
	remaining int
}

func newGrid(columns []string) *queryGrid {
	g := &queryGrid{QueryResult: QueryResult{Columns: columns, Rows: make([][]*string, 0)}, remaining: maxResultBytes}
	for _, name := range columns {
		g.remaining -= len(name)
	}
	return g
}

func (g *queryGrid) full() bool {
	g.Truncated = len(g.Rows) >= maxRows || (len(g.Rows)+1)*len(g.Columns) > maxCells
	return g.Truncated
}

func (g *queryGrid) put(row []*string, i int, value string) bool {
	g.remaining -= len(value)
	if g.remaining < 0 {
		g.Truncated = true
		return false
	}
	row[i] = &value
	return true
}
