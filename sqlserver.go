package main

import (
	"context"
	"crypto/rand"
	"database/sql"
	"errors"
	"fmt"
	"net"
	"net/url"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"time"

	mssql "github.com/microsoft/go-mssqldb"
	"github.com/microsoft/go-mssqldb/msdsn"
)

type SQLServerProfile struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Variable    string `json:"variable"`
	UseKeyring  bool   `json:"useKeyring"`
	Host        string `json:"host"`
	Port        int    `json:"port"`
	Database    string `json:"database"`
	User        string `json:"user"`
	WindowsAuth bool   `json:"windowsAuth"`
}

var serverName = regexp.MustCompile(`^[a-zA-Z0-9_.-]+$`)

func (p SQLServerProfile) config(password string, trust bool) (msdsn.Config, error) {
	var config msdsn.Config
	host, instance, named := strings.Cut(p.Host, `\`)
	if len(host) > 253 || (!serverName.MatchString(host) && net.ParseIP(host) == nil) || (named && !serverName.MatchString(instance)) {
		return config, errors.New("enter a server name or IP address, optionally followed by a backslash and instance name")
	}
	if p.Port < 0 || p.Port > 65535 || (named && p.Port != 0) {
		return config, errors.New("enter a port from 1 to 65535 or leave it blank for a named instance")
	}
	if strings.TrimSpace(p.Database) == "" {
		return config, errors.New("enter a database")
	}
	authenticator := ""
	switch {
	case p.WindowsAuth && runtime.GOOS == "windows":
		authenticator = "winsspi"
		p.User, password = "", ""
	case p.WindowsAuth:
		authenticator = "ntlm"
		domain, user, _ := strings.Cut(p.User, `\`)
		if strings.TrimSpace(domain) == "" || strings.TrimSpace(user) == "" || strings.Contains(user, `\`) || password == "" {
			return config, errors.New(`enter a Windows login as DOMAIN\username and a password`)
		}
	case strings.TrimSpace(p.User) == "" || password == "" || strings.Contains(p.User, `\`):
		return config, errors.New("enter a SQL Server login and password")
	}
	for _, v := range []string{instance, p.Database, p.User, password} {
		if len(v) > 1024 || strings.ContainsRune(v, 0) {
			return config, errors.New("invalid SQL Server connection details")
		}
	}
	if p.Port > 0 {
		host = net.JoinHostPort(host, strconv.Itoa(p.Port))
	} else if strings.Contains(host, ":") {
		host = "[" + host + "]"
	}
	params := url.Values{
		"database": {p.Database}, "app name": {"MdGeek"}, "encrypt": {"true"},
		"TrustServerCertificate": {strconv.FormatBool(trust)}, "tlsmin": {"1.2"}, "protocol": {"tcp"},
	}
	if authenticator != "" {
		params.Set("authenticator", authenticator)
	}
	u := url.URL{Scheme: "sqlserver", Host: host, Path: instance, RawQuery: params.Encode()}
	// Keep credentials out of the URL, including any errors from parsing it.
	config, err := msdsn.Parse(u.String())
	if err != nil {
		return config, errors.New("invalid SQL Server address or database")
	}
	config.User, config.Password = p.User, password
	return config, nil
}

// Test and Connect both check the requested database before changing the tab.
// The frontend keeps only an opaque ID for the lifetime of a connected tab.
func (a *App) connectSQLServer(p SQLServerProfile, password string, trust, testOnly bool) (string, error) {
	config, err := p.config(password, trust)
	if err != nil {
		return "", err
	}
	db := sql.OpenDB(mssql.NewConnectorConfig(config))
	db.SetMaxOpenConns(1)
	ctx, cancel := context.WithTimeout(a.ctx, 10*time.Second)
	defer cancel()
	if err := db.PingContext(ctx); err != nil {
		db.Close()
		if ctx.Err() != nil {
			return "", errors.New("SQL Server connection timed out")
		}
		if config.Password != "" {
			return "", errors.New(strings.ReplaceAll(err.Error(), config.Password, "[hidden]"))
		}
		return "", err
	}
	if testOnly {
		return "", db.Close()
	}
	id := rand.Text()
	a.servers.Store(id, db)
	return id, nil
}

func (a *App) CloseSQLServer(id string) {
	if db, ok := a.servers.LoadAndDelete(id); ok {
		db.(*sql.DB).Close()
	}
}

func (a *App) closeSQL() {
	a.queries.Range(func(id, _ any) bool { a.CancelQuery(id.(string)); return true })
	a.servers.Range(func(id, _ any) bool { a.CloseSQLServer(id.(string)); return true })
}

func (a *App) RunSQLServer(id, session, query string) (QueryResult, error) {
	return a.runQuery(id, query, func(ctx context.Context) (QueryResult, error) {
		db, ok := a.servers.Load(session)
		if !ok {
			return QueryResult{}, errors.New("reconnect to SQL Server before running a query")
		}
		if !serverSelect(query) {
			return QueryResult{}, errSelectOnly
		}
		result, err := selectServerRows(ctx, db.(*sql.DB), query)
		var serverError mssql.Error
		if errors.As(err, &serverError) && serverError.LineNo > 0 {
			return QueryResult{}, fmt.Errorf("line %d: %s", serverError.LineNo, serverError.Message)
		}
		return result, err
	})
}

func selectServerRows(ctx context.Context, db *sql.DB, query string) (QueryResult, error) {
	// Roll back each run as an extra precaution. Use a login with only read access.
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return QueryResult{}, err
	}
	defer tx.Rollback()
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	rows, err := tx.QueryContext(ctx, query)
	if err != nil {
		return QueryResult{}, err
	}
	defer rows.Close()
	columns, err := rows.Columns()
	if err != nil {
		return QueryResult{}, err
	}
	types, err := rows.ColumnTypes()
	if err != nil {
		return QueryResult{}, err
	}
	grid := newGrid(columns)
	values := make([]any, len(columns))
	dest := make([]any, len(columns))
	for i := range values {
		dest[i] = &values[i]
	}
	for rows.Next() {
		if grid.full() {
			cancel()
			return grid.QueryResult, nil
		}
		if err := rows.Scan(dest...); err != nil {
			return QueryResult{}, err
		}
		row := make([]*string, len(columns))
		for i, v := range values {
			if v != nil && !grid.put(row, i, serverCell(v, types[i].DatabaseTypeName())) {
				cancel()
				return grid.QueryResult, nil
			}
		}
		grid.Rows = append(grid.Rows, row)
	}
	if rows.NextResultSet() {
		cancel()
		return QueryResult{}, errSelectOnly
	}
	return grid.QueryResult, rows.Err()
}

func serverCell(value any, kind string) string {
	switch v := value.(type) {
	case []byte:
		switch strings.ToUpper(kind) {
		case "DECIMAL", "NUMERIC", "MONEY", "SMALLMONEY":
			return string(v)
		case "UNIQUEIDENTIFIER":
			var id mssql.UniqueIdentifier
			if id.Scan(v) == nil {
				return id.String()
			}
		}
		return fmt.Sprintf("[BLOB, %d bytes]", len(v))
	case time.Time:
		switch strings.ToUpper(kind) {
		case "DATE":
			return v.Format(time.DateOnly)
		case "TIME":
			return v.Format("15:04:05.9999999")
		case "DATETIMEOFFSET":
			return v.Format(time.RFC3339Nano)
		}
		return v.Format("2006-01-02 15:04:05.9999999")
	default:
		return fmt.Sprint(v)
	}
}

// Catch accidental writes and batches before sending SQL. Only SQL Server
// permissions can enforce read-only access. Skip quoted names and literals so
// a column such as [Update] or a string containing a semicolon still works.
var serverTokens = regexp.MustCompile(`(?is)--[^\r\n]*|/\*.*?\*/|'(?:''|[^'])*'|"(?:""|[^"])*"|\[(?:\]\]|[^\]])*\]|[a-z_@#][a-z0-9_@#$]*|\S`)

func serverSelect(query string) bool {
	started, selected, ended := false, false, false
	depth := 0
	prev := ""
	for {
		loc := serverTokens.FindStringIndex(query)
		if loc == nil {
			break
		}
		token := query[loc[0]:loc[1]]
		query = query[loc[1]:]
		if strings.HasPrefix(token, "--") || strings.HasPrefix(token, "/*") {
			if strings.HasPrefix(token, "/*") && strings.Contains(token[2:], "/*") {
				return false
			}
			continue
		}
		if ended {
			return false
		}
		word := strings.ToUpper(token)
		if !started && word != "SELECT" && word != "WITH" {
			return false
		}
		started = true
		switch word {
		case ";":
			ended = true
		case "VALUE":
			// Sequence values advance even if the transaction rolls back.
			if prev == "NEXT" {
				return false
			}
		case "(":
			depth++
		case ")":
			depth--
		case "SELECT":
			if depth == 0 {
				if selected && prev != "UNION" && prev != "ALL" && prev != "EXCEPT" && prev != "INTERSECT" {
					return false
				}
				selected = true
			}
		case "INTO", "INSERT", "UPDATE", "DELETE", "MERGE", "CREATE", "ALTER", "DROP", "TRUNCATE",
			"EXEC", "EXECUTE", "BEGIN", "COMMIT", "ROLLBACK", "GRANT", "REVOKE", "DENY", "BACKUP",
			"RESTORE", "USE", "SET", "DBCC", "RECONFIGURE", "SHUTDOWN", "GO", "BULK", "OPENROWSET", "OPENDATASOURCE":
			return false
		}
		prev = word
	}
	return selected
}
