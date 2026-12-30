# MdGeek

A Markdown editor with WYSIWYG and source views, tabs, a file tree, and themes. It comes as a Windows
desktop app and as a browser version for PCs that block unsigned programs.

## Linux desktop dictation

In a terminal tab or page chat, click **Dictate** or press **Ctrl+Shift+D**.
Speak into your default microphone, then use the same shortcut or click **Stop**.
Recording stops automatically after two minutes. Edit the transcript and click
**Insert**. Check the prompt before pressing Enter. Escape cancels dictation.

Whisper runs locally in English. Audio stays in memory and is discarded after
transcription or cancellation. Sending the prompt shares the text with the
selected assistant as usual.

For setup on Linux Mint, install uv, curl and pulseaudio-utils, then run
`bash setup-whisper.sh` from the project folder. It installs pywhispercpp and
the English base model (148 MB) under `~/.local/share/mdgeek/whisper`.
The app needs no network connection for dictation.

## Desktop page chat

Click Clippy in the lower right of a Markdown or HTML tab. Enter sends a question,
Shift+Enter adds a line, and Escape closes the panel. Each tab and provider has
its own conversation. Closing the tab clears it.

On Markdown tabs, ask Clippy to edit the page, then choose **Review changes**
to compare the proposal with your text. **Apply changes** uses normal autosave.
If the page changed while you waited, ask again. HTML and SQL are read-only in chat.

Send includes the current source (including unsaved edits and HTML comments),
your question and up to six recent exchanges. SQL tabs send only the query and
chat, excluding results and connection settings. Pages over 160 KB are rejected.

- Ollama is the default for each tab. It uses `http://192.168.50.135:11434` and
  defaults to `qwen3:14b`. The model dropdown refreshes when you open chat.
  Each tab remembers its choice until closed. Switching models keeps the conversation.
  To override the starting model, launch with
  `MDGEEK_OLLAMA_MODEL=your-model ./build/bin/MdGeek` from the project folder.
- OpenAI (Codex) sends the page to OpenAI through the installed Codex CLI.
  Sign in with ChatGPT. Your plan's Codex usage limits apply.
- Claude appears if Claude Code is installed. It uses that program's account
  and billing settings. MdGeek never switches to a cloud provider on failure.

## Browser version and installing

Open https://catfishsushi.github.io/MdGeek/ in **Edge or Chrome** on a computer. Firefox and Safari
can't run it, because they lack the browser feature MdGeek uses to read and save files on your PC.

- **Install it as an app:** click the install icon in the address bar (or the browser menu > "Install
  MdGeek"). It then opens from the Start menu or taskbar in its own window. Nothing is downloaded or
  run outside the browser, so a rule against unsigned programs doesn't block it.
- **Offline:** after one visit, MdGeek starts and works with no network connection.
- **Updates:** when a new version is ready, MdGeek says so. Click Reload to save everything and switch,
  or keep working and get it the next time MdGeek starts.
- **Opening .md files:** once installed, right-click a `.md` file > Open with > MdGeek.
- **Permission prompts:** the browser asks before MdGeek can read or save your files. After a restart
  it asks again when you first click a folder or file in the left pane; choose "Allow on every visit"
  to stop that. A file opened from File Explorer may show an Allow button before its first save.
- **Privacy:** your documents never leave your PC. The site only hands out MdGeek's own files.

The browser version can also run from a single file: `frontend/dist-web/index.html` works when
opened straight from disk, without installing or offline use.

## Building

- **Desktop app:** Run `wails build` in the repo root.
- **Windows x64 for one user:** With NSIS installed, run
  `wails build -platform windows/amd64 -nsis -installscope user` from Linux.
  `build/bin/MdGeek-amd64-user-installer.exe` installs under
  `%LOCALAPPDATA%\Programs\MdGeek` and registers shortcuts and Markdown files
  for the current user. It requests no administrator privileges. Workplace
  policies can still block unsigned apps.
- **Windows x64 for all users:** Omit `-installscope user` to build
  `build/bin/MdGeek-amd64-installer.exe`, which requests administrator access.
- **Browser version:** `cd frontend`, then `npm run build:web`. Output is `frontend/dist-web/`.
  `npm run preview:web` serves it at http://localhost:4173, where installing and offline use work
  without HTTPS.
- **Publishing:** every push to `main` builds the browser version and publishes it to GitHub Pages
  (`.github/workflows/pages.yml`).

## Live Development

To run in live development mode, run `wails dev` in the project directory. This will run a Vite development
server that will provide very fast hot reload of your frontend changes. If you want to develop in a browser
and have access to your Go methods, there is also a dev server that runs on http://localhost:34115. Connect
to this in your browser, and you can call your Go code from devtools.

You can configure the project by editing `wails.json`. More information about the project settings can be found
here: https://wails.io/docs/reference/project-config
