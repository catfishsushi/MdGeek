import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { sql, SQLite, MSSQL } from '@codemirror/lang-sql';
import { Compartment } from '@codemirror/state';
import { EditorView, keymap, lineNumbers } from '@codemirror/view';
import { CancelQuery, CloseSQLServer, PickSQLite, RunSQLite, RunSQLServer } from '../wailsjs/go/main/App';
import { backend } from './backend';
import { lookExtensions, type SourceLook } from './editors';
import { basename } from './paths';
import { connectServer, type ServerSession } from './sql-server';
import './sql.css';

export interface SqlTab {
  sqlNumber: number;
  title: string;
  queryText(): string;
  setLook(look: SourceLook): void;
  show(visible: boolean): void;
  close(): void;
}

type Divider = (box: HTMLElement, state: { stackRatio: number }, views: HTMLElement[]) => HTMLElement;
type Result = Awaited<ReturnType<typeof RunSQLite>>;
let nextTab = 0;
let nextRun = 0;

const example = `SELECT sqlite_version() AS version,
       6 * 7 AS answer,
       NULL AS missing;`;
const serverExample = `SELECT @@VERSION AS version,
       DB_NAME() AS [database],
       6 * 7 AS answer,
       NULL AS missing;`;
const listTables = `SELECT name, type
FROM sqlite_schema
WHERE type IN ('table', 'view')
ORDER BY name;`;

function grid(result: Result): HTMLTableElement {
  const table = document.createElement('table');
  table.setAttribute('aria-label', 'Query results');
  const header = table.createTHead().insertRow();
  for (const column of ['#', ...result.columns]) {
    const cell = document.createElement('th');
    cell.scope = 'col';
    cell.textContent = column;
    header.append(cell);
  }
  const body = table.createTBody();
  for (const [index, values] of result.rows.entries()) {
    const row = body.insertRow();
    row.insertCell().textContent = String(index + 1);
    for (const value of values) {
      const cell = row.insertCell();
      if (value === null) cell.className = 'sql-null';
      cell.textContent = value ?? 'NULL';
    }
  }
  return table;
}

export function createSqlTab(host: HTMLElement, look: SourceLook, divider: Divider, refresh: () => void): SqlTab {
  const sqlNumber = ++nextTab;
  const screen = document.createElement('section');
  screen.className = 'sql-screen';
  screen.hidden = true;
  screen.innerHTML = `
    <div class="sql-tools">
      <button class="btn sql-open">Open SQLite…</button>
      <button class="btn sql-server">SQL Server…</button>
      <span class="sql-path">In memory</span>
      <span class="sql-mode">Read-only</span>
      <button class="btn pri sql-run" title="Run one SELECT (Ctrl+Enter)">Run query</button>
      <button class="btn sql-stop" disabled>Stop</button>
    </div>
    <div class="sql-panes">
      <div class="sql-editor"></div>
      <div class="sql-output">
        <div class="sql-summary">
          <strong>Results</strong>
          <span role="status"></span>
          <button class="btn sql-copy" disabled>Copy table</button>
        </div>
        <div class="sql-grid" tabindex="0" aria-label="Query output"></div>
      </div>
    </div>`;
  const find = <T extends HTMLElement = HTMLElement>(selector: string) => screen.querySelector<T>(selector)!;
  const open = find<HTMLButtonElement>('.sql-open');
  const server = find<HTMLButtonElement>('.sql-server');
  const run = find<HTMLButtonElement>('.sql-run');
  const stop = find<HTMLButtonElement>('.sql-stop');
  const copy = find<HTMLButtonElement>('.sql-copy');
  const status = find('[role=status]');
  const output = find('.sql-grid');
  const box = find('.sql-panes');
  const top = find('.sql-editor');
  const bottom = find('.sql-output');
  top.after(divider(box, { stackRatio: 0.5 }, [top, bottom]));
  let path = '';
  let session: ServerSession | undefined;
  const language = new Compartment();
  const dialect = (server: boolean) => [
    sql({ dialect: server ? MSSQL : SQLite }),
    EditorView.contentAttributes.of({ 'aria-label': (server ? 'SQL Server' : 'SQLite') + ' query', spellcheck: 'false' }),
  ];
  let runId = '';
  let closed = false;
  let result: Result | undefined;
  const theme = new Compartment();
  const view = new EditorView({
    parent: top,
    doc: example,
    extensions: [
      lineNumbers(), history(), language.of(dialect(false)), theme.of(lookExtensions(look)),
      EditorView.updateListener.of(({ state }) => {
        run.textContent = state.selection.main.empty ? 'Run query' : 'Run selection';
      }),
      keymap.of([
        { key: 'Mod-Enter', run: () => { void execute(); return true; } },
        ...defaultKeymap, ...historyKeymap,
      ]),
    ],
  });

  function reset(message: string) {
    result = undefined;
    copy.disabled = true;
    output.replaceChildren();
    status.textContent = message;
  }

  function report(error: unknown) {
    reset('Error');
    const message = document.createElement('pre');
    message.textContent = String(error);
    output.append(message);
  }

  async function execute() {
    if (run.disabled || closed) return;
    const { doc, selection } = view.state;
    const { from, to, empty } = selection.main;
    const query = empty ? doc.toString() : doc.sliceString(from, to);
    if (!query.trim()) return reset('Enter a SELECT statement.');
    runId = String(++nextRun);
    run.disabled = open.disabled = server.disabled = true;
    stop.disabled = false;
    reset('Running…');
    const start = performance.now();
    try {
      const data = session
        ? await RunSQLServer(runId, session.id, query)
        : await RunSQLite(runId, path, query);
      if (closed) return;
      const elapsed = Math.round(performance.now() - start);
      output.replaceChildren(grid(data));
      const count = data.rows.length;
      status.textContent = (data.truncated ? 'Result limited · ' : '') +
        count + (count === 1 ? ' row' : ' rows') + ' · ' + elapsed + ' ms';
      result = data;
      copy.disabled = false;
    } catch (error) {
      if (!closed) {
        const offset = empty ? 0 : doc.lineAt(from).number - 1;
        report(String(error).replace(/^line (\d+):/, (_, n) => 'Line ' + (Number(n) + offset) + ':'));
      }
    } finally {
      runId = '';
      run.disabled = open.disabled = server.disabled = false;
      stop.disabled = true;
    }
  }

  run.onclick = execute;
  stop.onclick = () => {
    stop.disabled = true;
    void CancelQuery(runId).catch(report);
  };
  function disconnect() {
    if (session) void CloseSQLServer(session.id).catch(() => {});
    session = undefined;
  }

  async function changeConnection(sqlServer: boolean) {
    open.disabled = run.disabled = server.disabled = true;
    try {
      const next = sqlServer ? await connectServer(screen, session?.profile) : await PickSQLite();
      if (!next) return;
      if (closed) {
        if (typeof next !== 'string') await CloseSQLServer(next.id);
        return;
      }
      disconnect();
      if (typeof next === 'string') {
        path = next;
      } else {
        session = next;
        path = '';
      }
      const label = session ? session.target : path;
      find('.sql-path').textContent = find('.sql-path').title = label;
      find('.sql-mode').textContent = session ? 'SQL Server · SELECT' : 'Read-only';
      tab.title = 'SQL ' + sqlNumber + ' · ' + (session ? session.profile.name || session.profile.database || session.profile.variable : basename(path));
      const doc = view.state.doc.toString();
      const starter = session ? serverExample : listTables;
      view.dispatch({
        effects: language.reconfigure(dialect(!!session)),
        changes: [example, serverExample, listTables].includes(doc) && doc !== starter
          ? { from: 0, to: doc.length, insert: starter } : undefined,
      });
      reset('Ready · Ctrl+Enter to run');
      refresh();
      view.focus();
    } catch (error) {
      if (!closed) report(error);
    } finally {
      open.disabled = run.disabled = server.disabled = false;
    }
  }
  open.onclick = () => void changeConnection(false);
  server.onclick = () => void changeConnection(true);
  copy.onclick = async () => {
    if (!result) return;
    const text = [result.columns, ...result.rows]
      .map(row => row.map(value => value ?? 'NULL').join('\t')).join('\n');
    try {
      await backend.copyText(text);
      copy.textContent = 'Copied';
    } catch {
      copy.textContent = 'Copy failed';
    }
    window.setTimeout(() => { copy.textContent = 'Copy table'; }, 1600);
  };

  const tab: SqlTab = {
    sqlNumber,
    queryText: () => view.state.doc.toString(),
    title: 'SQL ' + sqlNumber,
    setLook(next) { view.dispatch({ effects: theme.reconfigure(lookExtensions(next)) }); },
    show(visible) {
      screen.hidden = !visible;
      if (visible) {
        view.requestMeasure();
        view.focus();
      }
    },
    close() {
      closed = true;
      if (runId) void CancelQuery(runId).catch(() => {});
      disconnect();
      view.destroy();
      screen.remove();
    },
  };
  reset('Try the example with Ctrl+Enter or choose a database.');
  host.append(screen);
  return tab;
}
