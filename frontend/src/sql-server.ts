import { Environment } from '../wailsjs/runtime/runtime';
import { CloseSQLServer, ForgetSQLServer, OpenSQLServer, SQLServerProfiles } from '../wailsjs/go/main/App';

type Profile = Parameters<typeof OpenSQLServer>[0];
export type ServerSession = Awaited<ReturnType<typeof OpenSQLServer>>;

function serverLabel(p: Profile): string {
  const target = p.variable || p.host + (p.port ? ',' + p.port : '') + ' / ' + p.database + ' · ' + (p.user || 'Windows Authentication');
  return p.name ? p.name + ' — ' + target : target;
}

export async function connectServer(host: HTMLElement, current?: Profile): Promise<ServerSession | undefined> {
  const onWindows = (await Environment()).platform === 'windows';
  const dialog = document.createElement('dialog');
  dialog.className = 'dialog compact-dialog sql-connect';
  dialog.setAttribute('aria-label', 'Manage SQL Server connections');
  dialog.innerHTML = `
    <form autocomplete="off">
      <h2>Manage SQL Server connections</h2>
      <fieldset>
        <div class="sql-saved">
          <select aria-label="Saved connections"><option value="">New connection</option></select>
          <button type="button" class="btn sql-forget" disabled>Forget</button>
        </div>
        <label>Name <input name="title" maxlength="64" placeholder="Optional connection name"></label>
        <label>Server <input name="host" required placeholder="Host or host\\instance" autofocus></label>
        <label>Port <input name="port" type="number" min="1" max="65535" placeholder="1433 or automatic"></label>
        <label>Database <input name="database" required></label>
        <label>Authentication
          <select name="authentication">
            <option value="sql">SQL Server Authentication</option>
            <option value="windows">Windows Authentication</option>
            <option value="env">Environment variable</option>
          </select>
        </label>
        <label hidden>Variable <input name="variable" required pattern="MDGEEK_SQL_[A-Z0-9_]+" placeholder="MDGEEK_SQL_REPORTS"></label>
        <small class="sql-auth-info" hidden></small>
        <label>Login <input name="user" required placeholder="SQL Server login"></label>
        <label>Password <input name="password" type="password" required></label>
        <label class="sql-check"><input type="checkbox" name="remember"> Remember credentials in the system keyring</label>
        <label class="sql-check"><input type="checkbox" name="trust"> Trust server certificate for this session</label>
        <small class="sql-trust-info">Encryption is always on. Trusting a certificate skips identity checks. Use only for testing.</small>
      </fieldset>
      <p>Use a read-only login. SQL Server permissions control what you can change.</p>
      <div role="status"></div>
      <div class="dialog-foot">
        <button type="button" class="btn sql-test">Test</button>
        <button type="button" class="btn sql-save">Save</button>
        <button type="button" class="btn sql-cancel">Cancel</button>
        <button type="submit" class="btn pri">Connect</button>
      </div>
    </form>`;
  const form = dialog.querySelector('form')!;
  const field = (name: string) => form.elements.namedItem(name) as HTMLInputElement;
  const saved = form.querySelector('select')!;
  const auth = form.querySelector<HTMLSelectElement>('select[name=authentication]')!;
  const info = form.querySelector<HTMLElement>('.sql-auth-info')!;
  const forget = form.querySelector<HTMLButtonElement>('.sql-forget')!;
  const status = form.querySelector<HTMLElement>('[role=status]')!;
  const test = form.querySelector<HTMLButtonElement>('.sql-test')!;
  const save = form.querySelector<HTMLButtonElement>('.sql-save')!;
  const submit = form.querySelector<HTMLButtonElement>('[type=submit]')!;
  const fields = form.querySelector('fieldset')!;
  const password = field('password');
  const remember = field('remember');
  const trust = field('trust');
  let saveOnConnect = false;
  let list: Profile[] = [];
  let session: ServerSession | undefined;
  const closed = new Promise<ServerSession | undefined>(resolve => {
    dialog.onclose = () => resolve(session);
  });
  const selected = () => list[saved.selectedIndex - 1];
  function profile(): Profile {
    const env = auth.value === 'env';
    return {
      id: selected()?.id ?? '', name: field('title').value.trim(),
      host: env ? '' : field('host').value.trim(), port: env ? 0 : Number(field('port').value),
      database: env ? '' : field('database').value.trim(), user: field('user').disabled ? '' : field('user').value.trim(),
      variable: env ? field('variable').value.trim() : '', windowsAuth: auth.value === 'windows',
      useKeyring: !remember.disabled && remember.checked,
    };
  }
  function show(name: string, visible: boolean) {
    const input = field(name);
    input.disabled = input.closest('label')!.hidden = !visible;
  }
  function update() {
    const env = auth.value === 'env';
    const windows = auth.value === 'windows';
    const login = !env && !(windows && onWindows);
    for (const name of ['host', 'port', 'database']) show(name, !env);
    for (const name of ['user', 'password', 'remember']) show(name, login);
    show('variable', env);
    show('trust', !env && !(login && remember.checked));
    if (trust.disabled) trust.checked = false;
    form.querySelector<HTMLElement>('.sql-trust-info')!.hidden = trust.disabled;
    info.hidden = !env && !windows;
    info.textContent = env ? 'Enter only the variable name. Set it to a SQL Server connection string before starting MdGeek. The server certificate is checked unless the string includes TrustServerCertificate=True.'
      : onWindows ? 'Uses your current Windows account.' : 'Enter DOMAIN\\username and your Windows password. The server must allow NTLM.';
    field('user').placeholder = windows ? 'DOMAIN\\username' : 'SQL Server login';
    const p = profile();
    const old = selected();
    const reuse = p.useKeyring && old?.useKeyring && old.host === p.host && old.port === p.port &&
      old.database === p.database && old.windowsAuth === p.windowsAuth && old.user === p.user;
    password.required = login && !reuse;
    password.placeholder = reuse ? 'Saved · type to replace' : '';
    const edited = old ? (Object.keys(p) as (keyof Profile)[]).some(k => p[k] !== old[k]) : !!p.name || p.useKeyring;
    saveOnConnect = edited || !!(reuse && password.value);
    submit.textContent = saveOnConnect ? 'Save & connect' : 'Connect';
  }
  function fill(p?: Profile) {
    field('title').value = p?.name ?? '';
    field('host').value = p?.host ?? '';
    field('port').value = p?.port ? String(p.port) : '';
    field('database').value = p?.database ?? '';
    field('variable').value = p?.variable ?? '';
    field('user').value = p?.user ?? '';
    auth.value = p?.variable ? 'env' : p?.windowsAuth ? 'windows' : 'sql';
    password.value = '';
    trust.checked = false;
    remember.checked = !!p?.useKeyring;
    forget.disabled = !selected();
    status.textContent = '';
    update();
    if (!p) field('host').focus();
    else if (password.required) password.focus();
    else submit.focus();
  }
  function busy(active: boolean) {
    fields.disabled = test.disabled = save.disabled = submit.disabled = active;
  }
  async function reload(p?: Profile) {
    list = await SQLServerProfiles();
    saved.length = 1;
    for (const item of list) saved.add(new Option(serverLabel(item), item.id));
    saved.selectedIndex = list.findIndex(item => item.id === p?.id) + 1;
    fill(selected() ?? (p?.id ? undefined : p));
  }
  async function connect(action: string) {
    if (submit.disabled || !form.reportValidity()) return;
    const p = profile();
    busy(true);
    status.textContent = 'Connecting…';
    try {
      const result = await OpenSQLServer(p, password.disabled ? '' : password.value, trust.checked, action);
      if (!dialog.open) {
        if (result.id) await CloseSQLServer(result.id);
      } else if (result.id) {
        session = result;
        dialog.close();
      } else if (action === 'save') {
        await reload(result.profile);
        status.textContent = 'Saved ' + result.target;
      } else {
        status.textContent = 'Connected to ' + result.target;
      }
    } catch (error) {
      status.textContent = String(error);
    } finally {
      busy(false);
    }
  }
  form.onsubmit = event => {
    event.preventDefault();
    void connect(saveOnConnect ? 'saveConnect' : 'connect');
  };
  test.onclick = () => void connect('test');
  save.onclick = () => void connect('save');
  form.querySelector<HTMLButtonElement>('.sql-cancel')!.onclick = () => dialog.close();
  form.oninput = event => {
    status.textContent = '';
    if (['host', 'port', 'database', 'user'].includes((event.target as HTMLInputElement).name)) password.value = '';
    update();
  };
  auth.onchange = () => {
    password.value = field('user').value = '';
    remember.checked = false;
    update();
  };
  saved.onchange = () => fill(selected());
  forget.onclick = async () => {
    const p = selected();
    if (!p || !window.confirm('Forget ' + serverLabel(p) + ' and any saved password?')) return;
    busy(true);
    try {
      await ForgetSQLServer(p.id);
      await reload();
    } catch (error) {
      status.textContent = String(error);
    } finally {
      busy(false);
    }
  };
  host.append(dialog);
  dialog.showModal();
  busy(true);
  try {
    await reload(current);
  } catch (error) {
    fill();
    status.textContent = String(error);
  }
  busy(false);
  if (!current) field('host').focus();
  else if (password.required) password.focus();
  else submit.focus();
  const connected = await closed;
  password.value = '';
  dialog.remove();
  return connected;
}
