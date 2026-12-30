// Everything the app needs from outside the page: files, dialogs, settings, links, and window events.
// The desktop build (Wails) gets these from Go; the browser build (npm run build:web) gets them
// from the browser's File System Access API. The rest of the frontend only talks to `backend`.
import { wailsBackend } from './wails';
import { webBackend } from './web';

/** One item in the sidebar file tree. */
export interface Entry {
  name: string;
  path: string;
  isDir: boolean;
}

/** A file's text plus its modified time, used to spot outside changes. */
export interface FileData {
  content: string;
  modTime: number;
}

/** One file in the Recent files list. */
export interface RecentFile {
  path: string;
  name: string;
  /** The folder it's in, shown under the name. "" when unknown (the browser version can't tell). */
  where: string;
}

/** How many files the Recent files list keeps. */
export const RECENT_MAX = 10;

export interface Backend {
  /** Files or folders the app was started with ("Open with"). */
  startupPaths(): Promise<string[]>;
  /** Subfolders and Markdown files directly inside dir, folders first. */
  listDir(dir: string): Promise<Entry[]>;
  listRuleFiles?(folders: string[]): Promise<{ files: Entry[]; skipped: number }>;
  isDir(path: string): Promise<boolean>;
  readFile(path: string): Promise<FileData>;
  /** The file's modified time. Fails if the file is gone. */
  statFile(path: string): Promise<number>;
  /** Saves text, creating the file if needed, and returns the new modified time. */
  writeFile(path: string, content: string): Promise<number>;
  /** Shows the "open file" dialog. Returns [] if cancelled. */
  pickFiles(): Promise<string[]>;
  /** Shows the "open folder" dialog. Returns "" if cancelled. */
  pickFolder(): Promise<string>;
  getDefaultFolder(): Promise<string>;
  setDefaultFolder(path: string): Promise<void>;
  /**
   * Asks where to save a new Markdown or HTML file, starting in the folder of near (a file or folder path; ""
   * lets the system choose), and creates it empty. Returns its path, or "" if cancelled. Choosing a file
   * that already exists opens it unchanged.
   */
  newFile(near: string, kind: 'md' | 'html' | ''): Promise<string>;
  /** Asks where to save an exported file and writes it. Returns where it went, or "" if cancelled. */
  saveExport(defaultName: string, content: string): Promise<string>;
  /** Opens a web link, or a local file that isn't Markdown, outside the app. */
  openLink(target: string): Promise<void>;
  copyText(text: string): Promise<void>;
  /** Opens File Explorer on the file's folder with the file selected. The browser version can't. */
  showInFolder(path: string): Promise<void>;
  getSetting(key: string): Promise<string>;
  setSetting(key: string, value: string): Promise<void>;
  /** A URL the page can load an image from, for an image at this path. */
  imageUrl(path: string): Promise<string> | string;
  /** Runs flush before the window closes. hasUnsaved says whether closing now would lose edits. */
  onClose(flush: () => Promise<void>, hasUnsaved: () => boolean): void;
  /** Files sent to an already-running app (a second "Open with"). */
  onOpenPaths(fn: (paths: string[]) => void): void;
  /** Files dropped onto the window from File Explorer, with the page position of the drop. */
  onFileDrop(fn: (x: number, y: number, paths: string[]) => void): void;
  /**
   * A new version of the app is downloaded and waiting. apply() switches to it and reloads the page,
   * so save everything first. The desktop app never calls this.
   */
  onUpdateReady(fn: (apply: () => void) => void): void;
  /** Makes the window fill the whole screen, or puts it back. Resolves once asked; may do nothing. */
  setFullScreen(on: boolean): Promise<void>;
  /** Calls fn when the window leaves full screen by some other way than setFullScreen (the browser's Esc). */
  onFullScreenExit(fn: () => void): void;
  /**
   * Looks for a new version now. 'found' means the onUpdateReady notice will show (or already has).
   * The desktop app always answers 'latest'.
   */
  checkForUpdate(): Promise<'found' | 'latest' | 'offline'>;
  /**
   * Asks for permission to save this file. Must run from a click. Returns whether it was given.
   * Saves throw NeedsPermission (./errors) when this is needed.
   */
  allowSaving(path: string): Promise<boolean>;
  /** The left pane's top-level files and folders from last session, in order. [] if none. */
  rememberedItems(list?: 'sidebar' | 'favorites'): Promise<{ path: string; isDir: boolean }[]>;
  /** Saves the left pane's top-level files and folders for next session. */
  rememberItems(items: { path: string; isDir: boolean }[], list?: 'sidebar' | 'favorites'): Promise<void>;
  /** Files opened lately, newest first, at most RECENT_MAX. Kept between sessions. */
  recentFiles(): Promise<RecentFile[]>;
  /** Puts a file at the top of the Recent files list (moving it there if it's already listed). */
  addRecent(path: string): Promise<void>;
  /** Takes one file off the Recent files list. */
  removeRecent(path: string): Promise<void>;
  clearRecent(): Promise<void>;
}

// Vite replaces import.meta.env.MODE with a fixed string at build time, so each build keeps only one.
export const backend: Backend = import.meta.env.MODE === 'web' ? webBackend : wailsBackend;
