import { CloseSQLServer, ConnectSQLServer } from '../wailsjs/go/main/App';
import { backend } from './backend';

type Profile = Parameters<typeof ConnectSQLServer>[0];
export type ServerSession = { id: string; profile: Profile };

const setting = 'sqlServerProfiles';

export function serverLabel(p: Profile): string {
  return p.host + (p.port ? ',' + p.port : '') + ' / ' + p.database + ' · ' + p.user;
}

async function profiles(): Promise<Profile[]> {
  const value: unknown = JSON.parse(await backend.getSetting(setting) || '[]');
  if (!Array.isArray(value)) throw new Error('Invalid saved connections.');
  return value.filter(p => p && typeof p.host === 'string' && Number.isInteger(p.port) &&
    typeof p.database === 'string' && typeof p.user === 'string')
    .map(({ host, port, database, user }) => ({ host, port, database, user }));
}

export async function connectServer(host: HTMLElement, current?: Profile): Promise<ServerSession | undefined> {
  const dialog = document.createElement('dialog');
  dialog.className = 'dialog compact-dialog sql-connect';
  dialog.setAttribute('aria-label', 'Connect to SQL Server');
  dialog.innerHTML = `
    <form autocomplete="off">
      <h2>Connect to SQL Server</h2>
      <fieldset>
        <div class="sql-saved">
          <select aria-label="Saved connections"><option value="">New connection</option></select>
          <button type="button" class="btn sql-forget" disabled>Forget</button>
        </div>
        <label>Server <input name="host" required placeholder="Host or host\\instance" autofocus></label>
        <label>Port <input name="port" type="number" min="1" max="65535" placeholder="1433 or automatic"></label>
        <label>Database <input name="database" required></label>
        <label>Login <input name="user" required placeholder="SQL Server login"></label>
        <label>Password <input name="password" type="password" required></label>
        <label class="sql-check"><input type="checkbox" name="remember"> Remember connection without password</label>
        <label class="sql-check"><input type="checkbox" name="trust"> Trust server certificate for this session</label>
        <small>Encryption is always on. Trusting a certificate skips identity checks. Use only for testing.</small>
      </fieldset>
      <p>Use a read-only login. SQL Server permissions control what you can change.</p>
      <div role="status"></div>
      <div class="dialog-foot">
        <button type="button" class="btn sql-test">Test connection</button>
        <button type="button" class="btn sql-cancel">Cancel</button>
        <button type="submit" class="btn pri">Connect</button>
      </div>
    </form>`;
  const form = dialog.querySelector('form')!;
  const field = (name: string) => form.elements.namedItem(name) as HTMLInputElement;
  const saved = form.querySelector('select')!;
  const forget = form.querySelector<HTMLButtonElement>('.sql-forget')!;
  const status = form.querySelector<HTMLElement>('[role=status]')!;
  const test = form.querySelector<HTMLButtonElement>('.sql-test')!;
  const submit = form.querySelector<HTMLButtonElement>('[type=submit]')!;
  const fields = form.querySelector('fieldset')!;
  let list: Profile[] = [];
  let session: ServerSession | undefined;
  const closed = new Promise<ServerSession | undefined>(resolve => {
    dialog.onclose = () => resolve(session);
  });
  function fill(p?: Profile) {
    field('host').value = p?.host ?? '';
    field('port').value = p?.port ? String(p.port) : '';
    field('database').value = p?.database ?? '';
    field('user').value = p?.user ?? '';
    field('password').value = '';
    field('trust').checked = false;
    field('remember').checked = false;
    forget.disabled = saved.value === '';
    status.textContent = '';
    field(p ? 'password' : 'host').focus();
  }
  function busy(active: boolean) {
    fields.disabled = test.disabled = submit.disabled = active;
  }
  async function connect(testOnly: boolean) {
    if (submit.disabled || !form.reportValidity()) return;
    const profile = {
      host: field('host').value.trim(), port: Number(field('port').value),
      database: field('database').value.trim(), user: field('user').value.trim(),
    };
    busy(true);
    status.textContent = 'Connecting…';
    try {
      const id = await ConnectSQLServer(profile, field('password').value, field('trust').checked, testOnly);
      if (!dialog.open) {
        if (id) await CloseSQLServer(id);
        return;
      }
      if (testOnly) {
        status.textContent = 'Connection succeeded.';
        return;
      }
      if (field('remember').checked) {
        const next = [profile, ...list.filter(p => JSON.stringify(p) !== JSON.stringify(profile))];
        try {
          await backend.setSetting(setting, JSON.stringify(next));
        } catch {
          await CloseSQLServer(id);
          throw new Error('Could not save the connection. Try again without Remember connection.');
        }
        if (!dialog.open) {
          await CloseSQLServer(id);
          return;
        }
      }
      session = { id, profile };
      dialog.close();
    } catch (error) {
      status.textContent = String(error);
    } finally {
      busy(false);
    }
  }
  form.onsubmit = event => { event.preventDefault(); void connect(false); };
  test.onclick = () => void connect(true);
  form.querySelector<HTMLButtonElement>('.sql-cancel')!.onclick = () => dialog.close();
  form.oninput = () => { status.textContent = ''; };
  saved.onchange = () => fill(list[saved.selectedIndex - 1]);
  forget.onclick = async () => {
    busy(true);
    try {
      const next = list.filter((_, i) => i !== saved.selectedIndex - 1);
      await backend.setSetting(setting, JSON.stringify(next));
      list = next;
      saved.remove(saved.selectedIndex);
      saved.selectedIndex = 0;
      fill();
    } catch {
      status.textContent = 'Could not remove the saved connection.';
    } finally {
      busy(false);
    }
  };
  host.append(dialog);
  dialog.showModal();
  fill(current);
  busy(true);
  try {
    list = await profiles();
    for (const p of list) saved.add(new Option(serverLabel(p)));
  } catch {
    field('remember').disabled = true;
    status.textContent = 'Could not load saved connections. You can still connect for this session.';
  }
  busy(false);
  field(current ? 'password' : 'host').focus();
  const connected = await closed;
  field('password').value = '';
  dialog.remove();
  return connected;
}
