import { test } from 'node:test';
import assert from 'node:assert/strict';
import { moveRootTab, saveLayout, restoreLayout } from './src/tab-session.ts';

const file = path => ({ path, view: 'source', stacked: true, stackRatio: 0.4, content: 'private text' });
const open = {
  file: async path => path === 'gone.md' ? null : file(path),
  terminal: startDir => ({ terminalNumber: 1, startDir }),
  sql: async () => ({ sqlNumber: 1 }),
  group: (name, lastActive) => ({ name, lastActive }),
  report: assert.fail,
};

test('restores order, separate groups with identical names, active tabs and tool metadata', async () => {
  const split = { left: file('a.md'), right: file('b.html') };
  const terminal = { terminalNumber: 2, startDir: '/tmp', name: 'Build' };
  const sql = { sqlNumber: 1, queryText: 'private query' };
  const first = open.group('Work', terminal);
  const second = open.group('Work', sql);
  const saved = saveLayout({
    entries: [split, terminal, sql], current: sql,
    tabGroups: new WeakMap([[split, first], [terminal, first], [sql, second]]),
    tabColors: new WeakMap([[split, '#abcdef']]),
  });
  assert.doesNotMatch(saved, /private/);
  const layout = await restoreLayout(saved, open);
  const [pair, shell, query] = layout.entries;
  assert.deepEqual(pair, split);
  assert.equal(shell.name, 'Build');
  assert.equal(shell.startDir, '/tmp');
  assert.equal(layout.current, query);
  assert.equal(layout.tabGroups.get(pair).lastActive, shell);
  assert.notEqual(layout.tabGroups.get(pair), layout.tabGroups.get(query));
  assert.equal(saveLayout(layout), saved);
});

test('keeps the surviving half of a split and skips missing or duplicate tabs', async () => {
  const layout = await restoreLayout(JSON.stringify([
    { kind: 'files', left: file('gone.md'), active: true },
    { kind: 'files', left: file('gone.md'), right: file('ok.md') },
    { kind: 'files', left: file('ok.md') },
  ]), open);
  assert.deepEqual(layout.entries, [file('ok.md')]);
  assert.equal(layout.current, layout.entries[0]);
});

test('an empty session stays empty', async () => {
  assert.equal(saveLayout(await restoreLayout('[]', open)), '[]');
});

test('moves groups in either direction and past single tabs without changing member order', async () => {
  const [a, b, c, d, solo] = ['a', 'b', 'c', 'd', 'solo'].map(file);
  const first = open.group('Work', c);
  const second = open.group('Work', b);
  const tabGroups = new WeakMap([[a, first], [c, first], [b, second], [d, second]]);
  const entries = moveRootTab([a, solo, b, c, d], tabGroups, first, second);
  assert.deepEqual(entries, [solo, b, d, a, c]);
  assert.deepEqual(moveRootTab(entries, tabGroups, first, second), [solo, a, c, b, d]);
  assert.deepEqual(moveRootTab(entries, tabGroups, first, solo), [a, c, solo, b, d]);
  assert.deepEqual(moveRootTab(entries, tabGroups, solo, first), [b, d, a, c, solo]);
  const saved = saveLayout({ entries, current: c, tabGroups, tabColors: new WeakMap() });
  const restored = await restoreLayout(saved, open);
  assert.equal(saveLayout(restored), saved);
});

test('keeps separate conversations in one folder through repeated restores', async () => {
  const entries = ['codex:01a2bb48-2fc6-7e30-914a-71eb36623d73', 'claude:12345678-1234-1234-1234-123456789abc']
    .map((resume, terminalNumber) => ({ terminalNumber, startDir: '/tmp', name: 'Work',
      conversation: { dir: '/project', resume, prompt: 'private' } }));
  const saved = saveLayout({ entries, current: entries[0], tabGroups: new WeakMap(), tabColors: new WeakMap() });
  assert.doesNotMatch(saved, /private/);
  const restored = await restoreLayout(saved, { ...open,
    terminal: (dir, resume) => ({ ...open.terminal(dir), conversation: { dir, resume } }),
  });
  assert.equal(saveLayout(restored), saved);
  assert.equal(restored.entries[1].startDir, '/project');
  restored.entries[0].conversation = undefined;
  assert.equal(JSON.parse(saveLayout(restored))[0].resume, undefined);
});
