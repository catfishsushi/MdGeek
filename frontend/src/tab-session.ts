import type { Entry, Tab, TabGroup } from './main';
import type { SqlTab } from './sql';
import type { TerminalTab } from './terminal';

// A group appears at its first member, even when other tabs separate its members.
export function moveRootTab(entries: Entry[], groups: WeakMap<Entry, TabGroup>,
  from: Entry | TabGroup, target: Entry | TabGroup): Entry[] {
  const membersByRoot = new Map<Entry | TabGroup, Entry[]>();
  for (const entry of entries) {
    const root = groups.get(entry) ?? entry;
    const members = membersByRoot.get(root);
    if (members) members.push(entry);
    else membersByRoot.set(root, [entry]);
  }
  const order = [...membersByRoot.keys()];
  const start = order.indexOf(from);
  const end = order.indexOf(target);
  if (start < 0 || end < 0 || start === end) return entries;
  order.splice(start, 1);
  order.splice(end, 0, from);
  return order.flatMap(item => membersByRoot.get(item)!);
}

interface Layout {
  entries: Entry[];
  current: Entry | null;
  tabGroups: WeakMap<Entry, TabGroup>;
  tabColors: WeakMap<Entry, string>;
}

// Store only layout metadata. The CLI owns conversation history.
export function saveLayout({ entries, current, tabGroups, tabColors }: Layout): string {
  const groups = new Map<TabGroup, number>();
  const file = ({ path, view, stacked, stackRatio }: Tab) => ({ path, view, stacked, stackRatio });
  return JSON.stringify(entries.map(entry => {
    const group = tabGroups.get(entry);
    if (group && !groups.has(group)) groups.set(group, groups.size);
    const tab = 'terminalNumber' in entry ? { kind: 'terminal', dir: entry.conversation?.dir ?? entry.startDir, name: entry.name, resume: entry.conversation?.resume }
      : 'sqlNumber' in entry ? { kind: 'sql' }
      : 'left' in entry ? { kind: 'files', left: file(entry.left), right: file(entry.right) }
      : { kind: 'files', left: file(entry) };
    return {
      ...tab, active: current === entry, color: tabColors.get(entry),
      group: group && { id: groups.get(group), name: group.name, selected: group.lastActive === entry },
    };
  }));
}

interface Openers {
  file(path: string): Promise<Tab | null>;
  terminal(dir: string, resume?: string): TerminalTab | null;
  sql(): Promise<SqlTab>;
  group(name: string, entry: Entry): TabGroup;
  report(message: string): void;
}

export async function restoreLayout(value: string, open: Openers): Promise<Layout> {
  const membersByRoot = JSON.parse(value || '[]');
  if (!Array.isArray(membersByRoot)) throw new Error('Invalid saved tabs');
  const layout: Layout = { entries: [], current: null, tabGroups: new WeakMap(), tabColors: new WeakMap() };
  const groups = new Map<number, TabGroup>();
  const paths = new Set<string>();

  async function file(saved: Partial<Tab> | undefined) {
    if (typeof saved?.path !== 'string' || !saved.path || paths.has(saved.path)) return null;
    paths.add(saved.path);
    const tab = await open.file(saved.path);
    if (tab) {
      if (saved.view === 'source' || saved.view === 'wysiwyg') tab.view = saved.view;
      tab.stacked = saved.stacked === true;
      if (typeof saved.stackRatio === 'number' && saved.stackRatio > 0 && saved.stackRatio < 1) {
        tab.stackRatio = saved.stackRatio;
      }
    }
    return tab;
  }

  for (const row of membersByRoot) {
    try {
      let entry: Entry | null;
      if (row?.kind === 'files') {
        const left = await file(row.left);
        const right = await file(row.right);
        entry = left && right ? { left, right } : left ?? right;
      } else if (row?.kind === 'terminal' && typeof row.dir === 'string') {
        entry = open.terminal(row.dir, typeof row.resume === 'string' ? row.resume : undefined);
        if (entry && typeof row.name === 'string') entry.name = row.name;
      } else if (row?.kind === 'sql') {
        entry = await open.sql();
      } else continue;
      if (!entry) continue;
      const saved = row.group;
      if (Number.isInteger(saved?.id) && typeof saved.name === 'string') {
        const group = groups.get(saved.id) ?? open.group(saved.name, entry);
        groups.set(saved.id, group);
        if (saved.selected) group.lastActive = entry;
        layout.tabGroups.set(entry, group);
      }
      if (typeof row.color === 'string' && /^#[0-9a-f]{6}$/i.test(row.color)) layout.tabColors.set(entry, row.color);
      layout.entries.push(entry);
      if (row.active) layout.current = entry;
    } catch (error) {
      open.report('Could not restore a tab. ' + error);
    }
  }
  layout.current ??= layout.entries[0] ?? null;
  return layout;
}
