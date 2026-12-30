package main

import (
	"crypto/tls"
	"database/sql"
	"errors"
	"os"
	"runtime"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/microsoft/go-mssqldb/integratedauth"
	"github.com/microsoft/go-mssqldb/msdsn"
	_ "github.com/ncruces/go-sqlite3/driver"
)

func TestSQLServerConfig(t *testing.T) {
	profile := SQLServerProfile{Host: "reports.local", Port: 1444, Database: "Sales & Support", User: "test@example.org"}
	password := "test ;@?#=+ &"
	cfg, err := profile.config(password, false)
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Host != profile.Host || cfg.Port != 1444 || cfg.Database != profile.Database || cfg.User != profile.User || cfg.Password != password {
		t.Fatal("connection fields changed")
	}
	if cfg.Encryption != msdsn.EncryptionRequired || cfg.TLSConfig == nil || cfg.TLSConfig.InsecureSkipVerify || cfg.TLSConfig.MinVersion < tls.VersionTLS12 || cfg.TLSConfig.ServerName != profile.Host {
		t.Fatal("expected TLS with server verification")
	}
	profile.Host, profile.Port = `reports.local\SQLEXPRESS`, 0
	cfg, err = profile.config(password, true)
	if err != nil || !strings.EqualFold(cfg.Instance, "SQLEXPRESS") || cfg.Host != "reports.local" || cfg.Port != 0 || !cfg.TLSConfig.InsecureSkipVerify || cfg.Encryption != msdsn.EncryptionRequired {
		t.Fatalf("named instance or certificate option failed: %v", err)
	}
	for _, host := range []string{"", "host;encrypt=false", "host,1433", "server?user=x", "server/path", "server\\", "/"} {
		profile.Host = host
		if _, err := profile.config(password, false); err == nil || strings.Contains(err.Error(), password) {
			t.Errorf("expected a safe error for %q", host)
		}
	}
	profile.Host = "localhost"
	profile.Port = 65536
	if _, err := profile.config(password, false); err == nil {
		t.Fatal("accepted invalid port")
	}
	profile.Port = 0
	if _, err := profile.config("", false); err == nil {
		t.Fatal("accepted empty password")
	}
}

func TestWindowsAuthentication(t *testing.T) {
	p := SQLServerProfile{Host: "reports.local", Database: "Sales", User: `OFFICE\ted`}
	if _, err := p.config("secret", false); err == nil {
		t.Fatal("SQL login accepted a Windows account")
	}
	p.WindowsAuth = true
	if runtime.GOOS != "windows" {
		for _, user := range []string{"", "ted", `OFFICE\`, `\ted`, `OFFICE\ted\extra`} {
			bad := p
			bad.User = user
			if _, err := bad.config("secret", false); err == nil {
				t.Errorf("accepted invalid login %q", user)
			}
		}
		if _, err := p.config("", false); err == nil {
			t.Fatal("NTLM requires a password")
		}
	}
	cfg, err := p.config("secret", false)
	if err != nil {
		t.Fatal(err)
	}
	if runtime.GOOS == "windows" {
		if cfg.Parameters["authenticator"] != "winsspi" || cfg.User != "" || cfg.Password != "" {
			t.Fatal("expected the current Windows account")
		}
	} else if cfg.Parameters["authenticator"] != "ntlm" || cfg.User != p.User || cfg.Password != "secret" {
		t.Fatal("expected NTLM with domain credentials")
	}
	if auth, err := integratedauth.GetIntegratedAuthenticator(cfg); err != nil || auth == nil {
		t.Fatalf("Windows authentication unavailable: %v", err)
	}
}

func TestServerSelect(t *testing.T) {
	for _, s := range []string{
		"SELECT @@VERSION AS version, DB_NAME() AS [database], 6 * 7 AS answer, NULL AS missing;",
		"-- comment\nWITH t AS (SELECT 1 AS x) SELECT x FROM t; /* end */",
		"SELECT N'it''s ; DELETE' AS [Update], [a]]b] FROM [Order]",
		"select (select 1) union all select 2",
	} {
		if !serverSelect(s) {
			t.Errorf("rejected %s", s)
		}
	}
	for _, s := range []string{"", "/* empty */", "DELETE FROM t", "WITH t AS (SELECT 1) DELETE FROM t",
		"SELECT 1; SELECT 2", "SELECT 1 SELECT 2", "SELECT 1 INTO t", "SELECT 1\nGO\nDROP TABLE t",
		"SELECT 1 -- comment\rDELETE FROM t", "SELECT 1 COMMIT", "SELECT * FROM t UPDATE t SET a=1",
		"SELECT NEXT VALUE FOR dbo.sequence1", "SELECT 1; EXEC p", "SELECT 1; -- ok\nSELECT 2"} {
		if serverSelect(s) {
			t.Errorf("accepted %s", s)
		}
	}
}

func TestSQLServerValues(t *testing.T) {
	for _, tc := range []struct {
		value      any
		kind, want string
	}{
		{int64(9223372036854775807), "BIGINT", "9223372036854775807"},
		{[]byte("123456789012345678.9900"), "DECIMAL", "123456789012345678.9900"},
		{[]byte{0x11, 0xff}, "VARBINARY", "[BLOB, 2 bytes]"},
		{time.Date(2026, 12, 18, 1, 2, 3, 0, time.UTC), "DATE", "2026-12-18"},
		{time.Date(2026, 12, 18, 1, 2, 3, 0, time.UTC), "TIME", "01:02:03"},
	} {
		if got := serverCell(tc.value, tc.kind); got != tc.want {
			t.Errorf("%s: got %q", tc.kind, got)
		}
	}
}

// Exercise the database/sql query and cleanup paths without requiring a server.
func TestSQLServerSession(t *testing.T) {
	app := &App{ctx: t.Context()}
	db, err := sql.Open("sqlite3", ":memory:")
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	app.servers.Store("first", db)
	defer app.closeSQL()
	run := func(s string) (QueryResult, error) { return app.RunSQLServer("run", "first", s) }
	if _, err := run("DROP TABLE x"); !errors.Is(err, errSelectOnly) {
		t.Fatal(err)
	}
	if _, err := run("SELECT 1\x00"); err == nil {
		t.Fatal("null character accepted")
	}
	if _, err := run("SELECT bad_column"); err == nil {
		t.Fatal("expected query error")
	}
	result, err := run("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n) SELECT * FROM n")
	if err != nil || len(result.Rows) != maxRows || !result.Truncated {
		t.Fatalf("row limit failed: %v", err)
	}
	result, err = run("SELECT 42 AS x, NULL AS x, '' AS missing")
	if err != nil || len(result.Rows) != 1 || result.Columns[1] != "x" || *result.Rows[0][0] != "42" || result.Rows[0][1] != nil || *result.Rows[0][2] != "" {
		t.Fatalf("unexpected result: %+v %v", result, err)
	}
	app.CloseSQLServer("first")
	if _, err := run("SELECT 1"); err == nil {
		t.Fatal("closed session still available")
	}
}

// Optional integration check for a dedicated read-only test login.
func TestLiveSQLServer(t *testing.T) {
	host := os.Getenv("MDGEEK_TEST_MSSQL_HOST")
	if host == "" {
		t.Skip("no test SQL Server configured")
	}
	profile := SQLServerProfile{WindowsAuth: os.Getenv("MDGEEK_TEST_MSSQL_WINDOWS_AUTH") == "1", Host: host, Database: os.Getenv("MDGEEK_TEST_MSSQL_DATABASE"), User: os.Getenv("MDGEEK_TEST_MSSQL_USER")}
	if port := os.Getenv("MDGEEK_TEST_MSSQL_PORT"); port != "" {
		var err error
		profile.Port, err = strconv.Atoi(port)
		if err != nil {
			t.Fatal(err)
		}
	}
	app := &App{ctx: t.Context()}
	defer app.closeSQL()
	id, err := app.connectSQLServer(profile, os.Getenv("MDGEEK_TEST_MSSQL_PASSWORD"), false, false)
	if err != nil {
		t.Fatal(err)
	}
	run := func(s string) (QueryResult, error) { return app.RunSQLServer("live", id, s) }
	result, err := run("SELECT @@VERSION AS version, DB_NAME() AS [database], 6 * 7 AS answer, NULL AS missing, CAST(123456789012345678.9900 AS decimal(22,4))")
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Rows) != 1 || !strings.EqualFold(*result.Rows[0][1], profile.Database) || *result.Rows[0][2] != "42" || result.Rows[0][3] != nil || *result.Rows[0][4] != "123456789012345678.9900" {
		t.Fatal("wrong SQL Server result")
	}
	if _, err := run("SELECT 1,\nFROM sys.objects"); err == nil || !strings.Contains(err.Error(), "line 2") {
		t.Fatalf("missing syntax error line: %v", err)
	}
	result, err = run("WITH n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 1001) SELECT i FROM n OPTION (MAXRECURSION 1100)")
	if err != nil || !result.Truncated || len(result.Rows) != maxRows {
		t.Fatalf("unexpected row limit: %v", err)
	}
}
