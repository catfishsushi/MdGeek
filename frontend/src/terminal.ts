import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import '@xterm/xterm/css/xterm.css';
import * as Go from '../wailsjs/go/main/App';
import { ClipboardGetText } from '../wailsjs/runtime/runtime';
import { backend } from './backend';

const defaults = {
  fontFamily: 'JetBrains Mono Variable, monospace',
  fontSize: '16',
  foreground: '#cdd6f4',
  background: '#1e1e2e',
  boldWeight: '700',
  boldHeight: '100',
  useBoldColor: 'false',
  boldColor: '#ff79ab',
  useBoldBackground: 'false',
  boldBackground: '#43354c',
  tabFont: 'sans-serif',
  tabSize: '17',
  tabWeight: '700',
  tabStyle: 'normal',
};

const launchCommands = {
  Codex: 'codex',
  Hermes: 'ssh -t newserver .local/bin/hermes',
};
export type TerminalAgent = keyof typeof launchCommands;

export interface TerminalTab {
  terminalNumber: number;
  readonly startDir: string;
  name: string;
  assistantActive: boolean;
  conversation?: { dir: string; resume: string };
  screen: HTMLElement;
  show(visible: boolean): void;
  insertDictation(text: string): string | void;
  close(): void;
}

export async function terminalTools(host: HTMLElement, bar: HTMLElement, report: (message: string) => void) {
  if (!(await Go.TerminalAvailable())) return null;
  const buildNumber = await Go.TerminalWindowsBuild();

  const style = { ...defaults };
  try {
    const saved = JSON.parse(await backend.getSetting('terminalStyle') || '{}');
    for (const key of Object.keys(defaults) as (keyof typeof defaults)[]) {
      if (typeof saved?.[key] === 'string') style[key] = saved[key];
    }
    // Increase older saved sizes once, keeping Styling in actual pixels.
    if (!saved?.version && typeof saved?.tabSize === 'string') {
      const size = Number(saved.tabSize);
      style.tabSize = size >= 8 && size <= 32 ? String(size + 2) : defaults.tabSize;
    }
  } catch {
    // An old or damaged setting can be replaced from Styling.
  }

  const weights: Record<string, 400 | 500 | 600 | 700> = { 400: 400, 500: 500, 600: 600, 700: 700 };
  const options = () => ({
    fontWeightBold: weights[style.boldWeight] ?? 700,
    fontFamily: style.fontFamily,
    fontSize: Number(style.fontSize) || Number(defaults.fontSize),
    theme: { foreground: style.foreground, background: style.background, cursor: style.foreground },
  });

  const applyStyle = () => {
    host.style.setProperty('--terminal-bold-height', String(Math.min(120, Math.max(75, Number(style.boldHeight) || 100)) / 100));
    host.classList.toggle('custom-bold-color', style.useBoldColor === 'true');
    host.classList.toggle('custom-bold-background', style.useBoldBackground === 'true');
    host.style.setProperty('--terminal-bold-color', style.boldColor);
    host.style.setProperty('--terminal-bold-background', style.boldBackground);
    bar.style.setProperty('--terminal-tab-font', style.tabFont);
    bar.style.setProperty('--terminal-tab-size', style.tabSize + 'px');
    bar.style.setProperty('--terminal-tab-weight', style.tabWeight);
    bar.style.setProperty('--terminal-tab-style', style.tabStyle);
  };
  applyStyle();
  const updates = new Set<() => void>();
  let next = 0;

  function create(dir: string, onSessionChange: (tab: TerminalTab) => void,
                  { resume = '', agent }: { resume?: string; agent?: TerminalAgent } = {}): TerminalTab {
    const screen = document.createElement('div');
    screen.className = 'terminal-screen';
    screen.style.backgroundColor = style.background;
    screen.hidden = true;
    host.append(screen);
    function openWebLink(event: MouseEvent, url: string) {
      if (event.button !== 0 || terminal.hasSelection()) return;
      if (!/^https?:\/\//i.test(url) || !URL.canParse(url)) return;
      void backend.openLink(url).catch((error) => report('Could not open link. ' + error));
    }

    const terminal = new Terminal({
      ...options(),
      scrollback: 10000,
      windowsPty: buildNumber ? { backend: 'conpty', buildNumber } : undefined,
      // Programs can give a hyperlink a different label. Show its destination on hover.
      linkHandler: {
        activate: openWebLink,
        hover: (_, url) => { screen.title = url; },
        leave: () => { screen.removeAttribute('title'); },
      },
    });
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.loadAddon(new WebLinksAddon(openWebLink));

    let id: number | undefined;
    let closed = false;
    let started = false;
    let ended = false;
    let timer = 0;
    let writes = Promise.resolve();
    let sizes = Promise.resolve();
    let restoring = Boolean(resume);
    let title = '';
    let nextCheck = 0;
    terminal.onTitleChange(value => {
      title = value;
      nextCheck = 0;
    });
    function updateSession(active: boolean, conversation?: TerminalTab['conversation']) {
      if (!active) {
        title = '';
        nextCheck = 0;
      }
      if (tab.assistantActive === active && tab.conversation?.resume === conversation?.resume
          && tab.conversation?.dir === conversation?.dir) return;
      tab.assistantActive = active;
      tab.conversation = conversation;
      onSessionChange(tab);
    }
    function finish(message: string) {
      if (closed || ended) return;
      ended = true;
      updateSession(false);
      window.clearTimeout(timer);
      terminal.write('\r\n' + message + '\r\n');
      if (id !== undefined) void Go.CloseTerminal(id).catch(report);
    }
    async function poll() {
      if (closed || ended || id === undefined) return;
      try {
        const result = await Go.ReadTerminal(id);
        if (closed || ended) return;
        if (result.data) {
          const bytes = Uint8Array.from(atob(result.data), (char) => char.charCodeAt(0));
          await new Promise<void>((resolve) => terminal.write(bytes, resolve));
        }
        if (closed || ended) return;
        if (result.assistantActive && performance.now() >= nextCheck) {
          nextCheck = performance.now() + 500;
          const found = await Go.TerminalConversation(id, title);
          if (closed || ended) return;
          // Keep the saved ID while the CLI loads its session metadata.
          if (found.resume) restoring = false;
          updateSession(true, found.resume ? found : restoring ? tab.conversation : undefined);
        } else if (!result.assistantActive && (tab.assistantActive || result.data)) {
          if (tab.assistantActive) restoring = false;
          updateSession(false, restoring ? tab.conversation : undefined);
        }
        if (result.exited) finish('Shell exited.');
        else timer = window.setTimeout(poll, screen.hidden ? 120 : 24);
      } catch (error) {
        finish('Could not read terminal output.');
        report(String(error));
      }
    }

    function send(bytes: Uint8Array) {
      if (id === undefined || ended || closed) return;
      const session = id;
      writes = writes.then(async () => {
        for (let offset = 0; offset < bytes.length && !closed && !ended; offset += 8192) {
          const data = String.fromCharCode(...bytes.subarray(offset, offset + 8192));
          await Go.WriteTerminal(session, btoa(data));
        }
      }).catch((error) => {
        if (!closed && !ended) report('Could not send terminal input. ' + error);
      });
    }

    terminal.onData((data) => send(new TextEncoder().encode(data)));
    terminal.onBinary((data) => send(Uint8Array.from(data, (char) => char.charCodeAt(0))));
    function setSize(cols: number, rows: number) {
      const session = id;
      if (session === undefined) return;
      sizes = sizes.then(async () => {
        if (!closed && !ended) await Go.ResizeTerminal(session, cols, rows);
      }).catch((error) => {
        if (!closed && !ended) report('Could not resize the terminal. ' + error);
      });
    }
    terminal.onResize(({ cols, rows }) => setSize(cols, rows));
    terminal.attachCustomKeyEventHandler((event) => {
      if (!event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return true;
      const key = event.key.toLowerCase();
      if (key === 'c' && terminal.hasSelection()) {
        event.preventDefault();
        if (event.type === 'keydown') {
          void backend.copyText(terminal.getSelection()).then(() => {
            if (!closed) terminal.clearSelection();
          }).catch((error) => report('Could not copy terminal text. ' + error));
        }
        return false;
      }
      if (key === 'v') {
        event.preventDefault();
        if (event.type === 'keydown') {
          void ClipboardGetText().then((text) => {
            if (!closed) terminal.paste(text);
          }).catch((error) => report('Could not paste into the terminal. ' + error));
        }
        return false;
      }
      return true;
    });

    const resize = () => {
      if (screen.clientWidth && screen.clientHeight) fit.fit();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(screen);
    const update = () => {
      terminal.options = options();
      screen.style.backgroundColor = style.background;
      resize();
    };
    updates.add(update);

    async function start() {
      started = true;
      try {
        const session = await Go.StartTerminal(dir, terminal.cols, terminal.rows, resume);
        if (closed) {
          await Go.CloseTerminal(session);
          return;
        }
        id = session;
        if (agent) send(new TextEncoder().encode(launchCommands[agent] + '\r'));
        setSize(terminal.cols, terminal.rows);
        void poll();
      } catch (error) {
        finish('Could not start the shell.');
        if (!closed) report(String(error));
      }
    }

    const tab: TerminalTab = {
      terminalNumber: ++next,
      startDir: dir,
      conversation: resume ? { dir, resume } : undefined,
      name: agent ?? '',
      assistantActive: false,
      screen,
      show(visible) {
        if (visible === !screen.hidden) return;
        screen.hidden = !visible;
        if (!visible) return;
        if (!started) terminal.open(screen);
        resize();
        terminal.focus();
        if (!started) void start();
      },
      insertDictation(text) {
        if (closed || ended || screen.hidden || id === undefined) return 'The terminal is no longer available.';
        terminal.paste(text);
        requestAnimationFrame(() => terminal.focus());
        return undefined;
      },
      close() {
        closed = true;
        window.clearTimeout(timer);
        updates.delete(update);
        observer.disconnect();
        terminal.dispose();
        screen.remove();
        if (id !== undefined) void Go.CloseTerminal(id).catch(report);
      },
    };
    return tab;
  }

  const dialog = document.querySelector<HTMLDialogElement>('#terminal-style')!;
  const form = dialog.querySelector('form')!;
  let save = Promise.resolve();
  function saveStyle() {
    const value = JSON.stringify({ ...style, version: 2 });
    save = save.then(() => backend.setSetting('terminalStyle', value))
      .catch((error) => report('Could not save terminal styling. ' + error));
  }
  for (const key of Object.keys(defaults) as (keyof typeof defaults)[]) {
    const input = form.elements.namedItem(key) as HTMLInputElement | HTMLSelectElement;
    const checkbox = input instanceof HTMLInputElement && input.type === 'checkbox' ? input : undefined;
    if (checkbox) checkbox.checked = style[key] === 'true';
    else input.value = style[key];
    input.addEventListener('input', () => {
      if (!input.value.trim() || !input.checkValidity()) return;
      style[key] = checkbox ? String(checkbox.checked) : input.value.trim();
      updateColorInputs();
      applyStyle();
      updates.forEach((update) => update());
    });
    input.addEventListener('change', saveStyle);
  }
  function updateColorInputs() {
    (form.elements.namedItem('boldColor') as HTMLInputElement).disabled = style.useBoldColor !== 'true';
    (form.elements.namedItem('boldBackground') as HTMLInputElement).disabled = style.useBoldBackground !== 'true';
  }
  updateColorInputs();
  dialog.addEventListener('close', saveStyle);
  return { create, style: () => dialog.showModal() };
}
