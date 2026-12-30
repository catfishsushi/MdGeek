// The sidebar file tree. Folders load their contents when first expanded.
// Each top-level folder has its own expansion state and scroll position.
import { backend, Entry } from './backend';
import { NoAccess } from './backend/errors';
import { basename, dirname, isInside, samePath } from './paths';

export type TreeItem = { path: string; isDir: boolean };
type Node = Pick<Entry, 'name' | 'path' | 'isDir'> & { isRuleFile?: boolean };

/** The parts of the sidebar, outside the tree itself, that show what is listed. */
export interface TreeChrome {
  sidebar: HTMLElement; // gets the class "has-items" while anything is listed
  title: HTMLElement;
  close: HTMLButtonElement;
  count: HTMLElement;
  where: HTMLElement;
}

const svg = (cls: string, paths: string) =>
  `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${paths}</svg>`;
const CHEVRON = svg('chev', '<path d="M9 6l6 6-6 6"/>');
const FOLDER_ICON = svg('ic', '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>');
const FILE_ICON = svg('ic', '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>');

// Only used for drawing the folder. Never pass it to file, terminal or favorites commands.
const rulesFolder = { name: 'AI Rules', path: '', isDir: true };

export class Tree {
  private roots: TreeItem[] = [];
  private showRules = false;
  private favorites: TreeItem[] = [];
  private sections = new Map<string, { element: HTMLElement; expanded: Set<string> }>();
  private active: string | null = null;

  constructor(
    private container: HTMLElement,
    private chrome: TreeChrome,
    private onOpenFile: (path: string) => void,
    private onSaveError: (message: string) => void,
  ) {}

  isFavorite(path: string): boolean {
    return this.favorites.some((item) => samePath(item.path, path));
  }

  // Keep the original order so removing a favorite restores its position.
  private get listed(): TreeItem[] {
    return [...this.favorites, ...this.roots.filter((r) => !this.isFavorite(r.path))];
  }

  get rulesVisible(): boolean {
    return this.showRules;
  }

  async setRulesVisible(visible: boolean): Promise<void> {
    await backend.setSetting('showRules', String(visible));
    this.showRules = visible;
    this.render();
  }

  async restore(items: TreeItem[]): Promise<void> {
    if (backend.listRuleFiles) {
      this.showRules = (await backend.getSetting('showRules').catch((error) => {
        this.onSaveError('Could not restore AI Rules setting: ' + error);
        return '';
      })) !== 'false';
    }
    const favorites = await backend.rememberedItems('favorites').catch((error) => {
      this.onSaveError('Could not restore favorites: ' + error);
      return [];
    });
    this.favorites = favorites;
    this.roots = [...items.filter((it) => !this.roots.some((r) => samePath(r.path, it.path))), ...this.roots];
    this.render();
  }

  private saveRoots(): void {
    void backend.rememberItems(this.roots.slice()).catch((e) => this.onSaveError('Could not save Explorer: ' + e));
  }

  add(items: TreeItem[]): void {
    for (const item of items) {
      if (!this.roots.some((r) => samePath(r.path, item.path))) this.roots.push(item);
    }
    this.saveRoots();
    this.render();
  }

  clear(): void {
    this.roots = [];
    this.saveRoots();
    this.render();
  }

  /** Whether the path is already in the pane, listed itself or inside a listed folder. */
  shows(path: string): boolean {
    return this.listed.some((r) => (r.isDir ? isInside(path, r.path) : samePath(r.path, path)));
  }

  /** The first folder listed in the pane, or null if only files (or nothing) are listed. */
  firstFolder(): string | null {
    return this.listed.find((r) => r.isDir)?.path ?? null;
  }

  /** The listed folder that contains the path, if any. */
  rootFor(path: string): string | null {
    return this.listed.find((r) => r.isDir && isInside(path, r.path))?.path ?? null;
  }

  private remove(path: string): void {
    this.roots = this.roots.filter((r) => r.path !== path);
    this.saveRoots();
    this.render();
  }

  singleItem(): TreeItem | undefined {
    const items = this.listed;
    return items.length === 1 ? items[0] : undefined;
  }

  /** Header and footer: what is listed, how many files are showing, and where they are. */
  private showChrome(): void {
    const r = this.listed;
    this.chrome.close.disabled = !this.roots.some((item) => !this.isFavorite(item.path));
    const { sidebar, title, where } = this.chrome;
    sidebar.classList.toggle('has-items', r.length > 0 || this.showRules);
    title.textContent =
      r.length === 0 ? 'No folder open' : r.length === 1 ? basename(r[0].path) || r[0].path : `${r.length} items`;
    title.title = r.map((x) => x.path).join('\n');
    where.textContent = r.length === 1 ? r[0].path : '';
    where.title = where.textContent;
    this.updateCount();
  }

  /** Counts the files currently showing; files inside closed folders aren't loaded yet, so aren't counted. */
  private updateCount(): void {
    const n = this.container.querySelectorAll('.node.file').length;
    this.chrome.count.textContent = `${n} file${n === 1 ? '' : 's'} shown`;
  }

  setActive(path: string | null): void {
    this.active = path;
    this.container.querySelectorAll<HTMLElement>('.node.active').forEach((n) => n.classList.remove('active'));
    if (!path) return;
    this.container.querySelectorAll<HTMLElement>('.node[data-path]').forEach((n) => {
      if (n.dataset.path === path) n.classList.add('active');
    });
  }

  refresh(): void {
    this.render(true);
  }

  // Reuse existing sections when adding or favoriting an item so other trees stay in place.
  private render(refresh = false): void {
    const listed = this.showRules ? [rulesFolder, ...this.listed] : this.listed;
    this.container.querySelector('.side-empty')?.remove();
    for (const [path, section] of this.sections) {
      if (!listed.some((item) => item.path === path)) {
        section.element.remove();
        this.sections.delete(path);
      }
    }
    if (!listed.length) {
      const msg = document.createElement('div');
      msg.className = 'side-empty';
      msg.textContent = 'Open or drop folders here. Right-click a file or folder to add it to favorites.';
      this.container.append(msg);
    }
    listed.forEach((item, index) => {
      const { path } = item;
      let section = this.sections.get(path);
      if (!section || refresh) {
        const expanded = section?.expanded ?? new Set<string>();
        const scroll = section?.element.lastElementChild?.scrollTop ?? 0;
        section?.element.remove();
        const node = item === rulesFolder ? rulesFolder : { ...item, name: basename(path) || path };
        const element = this.buildNode(node, 0, expanded, scroll);
        element.classList.add('tree-root');
        if (item !== rulesFolder) this.addRemoveButton(element.firstElementChild as HTMLElement, path);
        section = { element, expanded };
        this.sections.set(path, section);
      }
      const at = this.container.children[index];
      if (at !== section.element) this.container.insertBefore(section.element, at ?? null);
    });
    this.container.querySelectorAll<HTMLElement>('.node[data-path]').forEach((row) => {
      this.markFavorite(row, row.dataset.path!);
    });
    this.showChrome();
  }

  private markFavorite(row: HTMLElement, path: string): void {
    const favorite = this.isFavorite(path);
    row.classList.toggle('favorite', favorite);
    row.querySelector('.node-action')?.setAttribute('aria-description', favorite ? 'Favorite' : '');
  }

  toggleFavorite({ path, isDir }: TreeItem): void {
    this.favorites = this.isFavorite(path)
      ? this.favorites.filter((item) => !samePath(item.path, path))
      : [...this.favorites, { path, isDir }];
    this.render();
    void backend.rememberItems(this.favorites, 'favorites')
      .catch((e) => this.onSaveError('Could not save favorites: ' + e));
  }

  private addRemoveButton(row: HTMLElement, path: string): void {
    const btn = document.createElement('button');
    btn.className = 'remove';
    btn.textContent = '×';
    btn.title = 'Remove from list (the file stays on disk)';
    btn.setAttribute('aria-label', 'Remove from list');
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      void this.remove(path);
    });
    row.appendChild(btn);
  }

  private async fillRules(parent: HTMLElement, expanded: Set<string>): Promise<void> {
    if (!backend.listRuleFiles) return;
    const status = document.createElement('div');
    status.className = 'tree-empty';
    status.setAttribute('role', 'status');
    status.textContent = 'Looking for rule files…';
    parent.append(status);
    try {
      const folders = this.listed.filter((item) => item.isDir).map((item) => item.path);
      const { files, skipped } = await backend.listRuleFiles(folders);
      status.textContent = files.length ? 'Edits autosave to the original files.' : 'No rule files found.';
      if (skipped) status.textContent += ` Could not check ${skipped} locations.`;
      for (const file of files) {
        const node = this.buildNode({ ...file, isRuleFile: true }, 1, expanded);
        const label = node.querySelector<HTMLElement>('.label')!;
        const location = document.createElement('small');
        location.textContent = dirname(file.path);
        label.classList.add('rule-label');
        label.append(location);
        parent.append(node);
      }
    } catch (error) {
      status.textContent = 'Could not find rule files. ' + error;
    }
  }

  private async fill(parent: HTMLElement, dir: string, depth: number, expanded: Set<string>): Promise<void> {
    let entries: Entry[];
    try {
      entries = await backend.listDir(dir);
    } catch (e) {
      const msg = document.createElement('div');
      msg.className = 'tree-empty';
      if (e instanceof NoAccess) {
        // The click is what lets the browser show its "allow access" prompt.
        const ask = document.createElement('button');
        ask.className = 'btn';
        ask.textContent = `Allow access to ${basename(dir) || dir}`;
        ask.addEventListener('click', () => {
          parent.replaceChildren();
          void this.fill(parent, dir, depth, expanded).then(() => this.updateCount());
        });
        msg.append(ask);
      } else {
        msg.textContent = String(e);
      }
      parent.appendChild(msg);
      return;
    }
    if (entries.length === 0 && depth === 1) {
      const msg = document.createElement('div');
      msg.className = 'tree-empty';
      msg.textContent = 'No Markdown or HTML files here.';
      parent.appendChild(msg);
      return;
    }
    for (const entry of entries) {
      parent.appendChild(this.buildNode(entry, depth, expanded));
    }
  }

  private buildNode(entry: Node, depth: number, expanded: Set<string>, scroll = 0): HTMLElement {
    const wrap = document.createElement('div');
    const row = document.createElement('div');
    row.className = 'node ' + (entry.isDir ? 'dir' : 'file');
    if (entry !== rulesFolder) row.dataset.path = entry.path;
    const action = document.createElement('button');
    action.className = 'node-action';
    row.append(action);
    // Files line up with folder icons: they have no arrow (14px) or the gap after it (8px).
    if (!entry.isRuleFile) action.style.paddingLeft = 8 + depth * 18 + (entry.isDir ? 0 : 22) + 'px';
    const ext = entry.isDir || entry.isRuleFile ? '' : (/\.[^.]+$/.exec(entry.name)?.[0] ?? '');
    const label = document.createElement('span');
    label.className = 'label';
    label.textContent = ext ? entry.name.slice(0, -ext.length) : entry.name;
    label.title = entry === rulesFolder
      ? 'Find global rules and rules in ~/dev and Explorer folders. Refresh to search again.'
      : entry.path;
    action.insertAdjacentHTML('beforeend', entry.isDir ? CHEVRON + FOLDER_ICON : FILE_ICON);
    action.append(label);
    if (ext) {
      const tag = document.createElement('span');
      tag.className = 'ext';
      tag.textContent = ext.toLowerCase();
      action.append(tag);
    }
    this.markFavorite(row, entry.path);
    wrap.appendChild(row);

    if (entry.isDir) {
      const setOpen = (open: boolean) => {
        row.classList.toggle('open', open);
        action.setAttribute('aria-expanded', String(open));
        wrap.classList.toggle('expanded', open);
        // Each load gets a fresh container so a late response cannot reopen a closed folder.
        row.nextElementSibling?.remove();
        if (open) {
          expanded.add(entry.path);
          const kids = document.createElement('div');
          kids.className = 'children';
          wrap.append(kids);
          const loaded = entry === rulesFolder
            ? this.fillRules(kids, expanded)
            : this.fill(kids, entry.path, depth + 1, expanded);
          void loaded.then(() => {
            kids.scrollTop = scroll;
            scroll = 0;
            this.updateCount();
          });
        } else {
          expanded.delete(entry.path);
          this.updateCount();
        }
      };
      action.setAttribute('aria-expanded', 'false');
      if (expanded.has(entry.path)) setOpen(true);
      action.addEventListener('click', () => setOpen(!expanded.has(entry.path)));
    } else {
      if (entry.path === this.active) row.classList.add('active');
      action.addEventListener('click', () => this.onOpenFile(entry.path));
    }
    return wrap;
  }
}
