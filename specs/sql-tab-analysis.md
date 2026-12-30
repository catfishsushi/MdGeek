# SQL tabs in MdGeek

**Feasibility review, 2026-12-18.** A desktop SQL tab is practical on Linux and Windows. MdGeek can use its existing editor and tab bar, with Go connecting directly to the database. The main work is handling credentials, cancellation and large results consistently across three database engines.

## SQL Server on the desktop

Close the old copy of MdGeek and start `/home/ted/dev/MdGeek/build/bin/MdGeek`. Choose **New SQL** and **SQL Server…**. Enter a host or IP address, database, SQL Server login and password. Leave the port blank for the default port (1433) or for a named instance such as `server\SQLEXPRESS`. For a fixed port, enter just the host and use the separate port field. Each developer saves their own connections. Give a connection a name such as **Sales reporting** and choose how to sign in.

- **SQL Server Authentication** uses a SQL login. Check **Remember credentials** to store the password in the Linux desktop keyring (Secret Service, such as GNOME Keyring) or Windows Credential Manager. A locked keyring may prompt you to unlock it. Leave the box clear to enter the password each time.
- **Windows Authentication** uses your signed-in account on Windows. On Linux, enter `DOMAIN\username` and a password. The server must support NTLM. You can save this password in the keyring too.
- **Environment variable** reads a SQL login connection string from the environment that launched MdGeek. For example, set `MDGEEK_SQL_REPORTS` to a value in the form `Server=db.example.org,1433;Database=Sales;User Id=reader;Password=<password>`. Enter only the variable name in MdGeek. Use uppercase letters, digits and underscores after `MDGEEK_SQL_`. Fully quit and restart MdGeek after changing the value. MdGeek takes the server, port, database and login details from the string and always encrypts the connection. It checks the server certificate unless the string explicitly includes `TrustServerCertificate=True`. It saves only the reference and profile metadata. MdGeek removes these variables from its child process environment, but shell startup files can set them again. Prefer the keyring if you don't already use environment variables.

**Save** tests the connection and stores it without switching tabs. **Save & connect** also opens it in the current tab. Next time, pick the saved connection and choose **Connect**. Edit a saved entry and save again to rename it or replace a password. Changing the server, port, database, login or authentication method requires fresh credentials. Choose **New connection** to create a separate entry. **Forget** removes the entry and its stored password. It leaves open sessions and external environment variables alone.

- Use a login with read-only permissions. The editor checks for a single SELECT, allows common table expressions and rolls back the transaction after each run. These checks catch common mistakes. Only the database can enforce permissions. Batches, GO and editing data are outside the scope of this version.
- The [Microsoft driver](https://github.com/microsoft/go-mssqldb#connection-parameters-and-dsn) uses encrypted TCP connections. By default MdGeek checks the server certificate. **Trust server certificate** skips that check for this session and is intended only for testing. Saved passwords require certificate verification. For environment variables, the connection string decides.
- Choose **Test** to check the login and database without switching. Choose **Connect** to use the connection in this tab. Either action can time out after ten seconds. The tab shows the server, database and login. Connecting never runs the editor contents.
- Press **Ctrl+Enter** on the supplied SQL Server example. Expect the server version, current database, 42 and NULL. Try a syntax error and a selection, then switch to SQLite and check that your own query stays in the editor while the results clear.

The [SQL Server tests](../sqlserver_test.go) cover connection options, query checks, values, row limits and session cleanup. They use a temporary in-memory database for the shared Go database interface. The optional `TestLiveSQLServer` runs only when `MDGEEK_TEST_MSSQL_HOST` is set. It also reads `MDGEEK_TEST_MSSQL_DATABASE`, `MDGEEK_TEST_MSSQL_USER`, `MDGEEK_TEST_MSSQL_PASSWORD` and optionally `MDGEEK_TEST_MSSQL_PORT` from the environment. Use a dedicated test login and a server with a trusted certificate.

## SQLite on the desktop

SQLite queries and file choices last until the tab closes. Saved SQLite connections and PostgreSQL are still planned. The SQLite implementation uses [go-sqlite3](https://pkg.go.dev/github.com/ncruces/go-sqlite3@v0.35.0) for access to the [SQLite authorizer](https://sqlite.org/c3ref/set_authorizer.html) and the unparsed text after the first statement. It opens existing files read-only. The query timeout is 30 seconds. The grid stops at 1,000 rows, 50,000 cells or 4 MiB of result text, whichever comes first.

To check the Linux build, close any older copy of MdGeek and run `/home/ted/dev/MdGeek/build/bin/MdGeek`.

1. Click **New SQL** and press **Ctrl+Enter**. The sample should return the SQLite version, 42 and a distinct NULL value.
2. Choose **Open SQLite** and pick a local database. Run the suggested query to list its tables and views. The query only replaces the initial sample if you have left it unchanged.
3. Introduce a spelling error in the query and run it again. The error should replace the previous results. Correct the error and rerun.
4. Open a second SQL tab. Paste the sample twice. Running both statements should fail. Select just one and press **Ctrl+Enter** to run it. Check that the first tab still has its own results.
5. Drag the divider or focus it and use the arrow keys. Try **Copy table** and paste into a text editor. It should include the column names and tab-separated data.

The automated tests in [sqlite_test.go](../sqlite_test.go) use temporary databases. Run `go test ./...` from the project root to repeat them.

## Original design and future options

Choose **New SQL Tab**, select a saved connection or add one, and use **Test Connection** before saving. Keep the current server and database or SQLite filename visible beside **Run**. Each tab should keep its own connection choice, SQL and results when switching tabs.

Use the split editor and results layout familiar to [DBeaver users](https://dbeaver.com/docs/dbeaver/SQL-Execution/). Make the divider draggable. Start with **Run selection** when text is highlighted and **Run query** for the editor contents otherwise. Use Ctrl+Enter for the same action. Show the scope on the button so the user knows what will run. This avoids having to recognize statement boundaries in three dialects. Initially target one query returning one grid per run.

The lower pane should show a scrollable HTML table with fixed column headings, selectable cells, a row count and elapsed time. Show NULL distinctly from an empty string. On failure, replace the grid with the database message and highlight the location in the editor when the driver supplies one. Account for where a selection began. Clear old results when changing connections.

## How it fits the code

- In [main.ts](../frontend/src/main.ts), the tab bar already supports files, split views and terminals. Add SQL as another kind of tab. Share the handling for tabs without files, including focus, keyboard shortcuts, closing and session restore. Keep SQL separate from document autosave. Opening or restoring a tab should never run SQL.
- Reuse CodeMirror. The installed `@codemirror/lang-sql` package includes MSSQL, SQLite and PostgreSQL. Declare it as a direct dependency when importing it. A plain table is enough for bounded results. A specialized grid becomes useful if editing cells or scrolling through very large results becomes a requirement.
- Follow [terminal.go](../terminal.go) and [main.go](../main.go) for calls from the desktop interface to Go and cleanup on exit. For the server databases, use Go's `database/sql` with [go-mssqldb](https://pkg.go.dev/github.com/microsoft/go-mssqldb) and [pgx/stdlib](https://pkg.go.dev/github.com/jackc/pgx/v5/stdlib). Verify compatible driver versions for the project's Go toolchain and both operating systems.
- The [browser build](../frontend/src/backend/index.ts) has no Go backend. Normal sites lack the [direct network sockets](https://developer.chrome.com/docs/iwa/developer-policy) needed for standard SQL Server and PostgreSQL connections. Adding an authenticated service would change deployment and privacy. [SQLite in a browser](https://sqlite.org/wasm/doc/trunk/index.md) is a separate option.

## Important safeguards

- [settings.go](../settings.go) writes plain JSON. If saving passwords is added, keep a profile ID, nickname and engine there. Store the complete server connection string in the [operating system keyring](https://github.com/zalando/go-keyring) under that ID. If the keyring is unavailable, offer a session-only connection. For SQLite, use a file picker and remember the path. Keep secrets out of logs, error messages and restored tab data. Pass the profile ID back to Go on each run.
- Start with [limited database accounts](https://cheatsheetseries.owasp.org/cheatsheets/Database_Security_Cheat_Sheet.html) for SQL Server and PostgreSQL and open the chosen SQLite file with `OPEN_READONLY`. A login with write permissions can change data even if the interface only displays results. Checking the first word of SQL cannot enforce read-only access.
- Give each run its own [cancellation and timeout](https://go.dev/doc/database/cancel-operations). Cancel on tab close and discard late responses. Start with 1,000 displayed rows and a byte limit in Go, and visibly mark truncated results. These limits protect the interface but do not limit the work the database may perform.
- Send ordered columns and rows so duplicate column names survive. Preserve exact decimals and large integers as text. Render both results and errors as plain text so returned HTML cannot run inside MdGeek.

## What to verify first

Test one valid query, one syntax error, cancellation and an oversized result on all three engines. Check that closing one tab leaves other queries alone and restarting restores no secrets or results. Test the actual SQL Server sign-in method on Linux and Windows. Confirm the browser build still works without the SQL tools.

Decide whether the goal includes changing data or running complete scripts. Those add affected-row counts, multiple result sets, transaction handling and support for commands such as [SQL Server's GO](https://learn.microsoft.com/en-us/sql/t-sql/language-elements/sql-server-utilities-statements-go?view=sql-server-ver17). Opening and saving SQL files would also require extending the current Markdown and HTML file filters in [app.go](../app.go) and [paths.ts](../frontend/src/paths.ts).
