# Local coding with Ollama

In an MdGeek desktop terminal running Codex, ask “Use localcode for the small parts of this task and review the results.” Normal requests stay Codex-only. There is no slash command yet.

Codex decides which parts are small enough to delegate. Use existing tests with clear expected behavior. Keep design decisions, broad refactors, secrets and security-sensitive work with Codex.

## Single-file mode

Run from the project root with Python 3.11+, Git and Bubblewrap (`bwrap`, for checks). No Python packages are needed. The command works in other projects too. This example assumes the project has the two named files.

```bash
/home/ted/dev/MdGeek/tools/localcode tabs.cjs \
  'Implement closeTab without changing the input array. Prefer the right neighbor, then left, then null. Empty IDs are valid.' \
  -o close-tab.patch --fixture check.cjs --check node check.cjs
```

Review the result with `cat close-tab.patch` and `git apply --check close-tab.patch`. After review, use `git apply close-tab.patch` and run the project's normal tests. The command leaves the original file untouched and refuses to overwrite a patch. Use a fresh output path for each attempt.

- The default is `gemma4:12b` on `http://RetroSpex:11434` over Tailscale, with thinking disabled. Override with `--model` and `--url`, or set `LOCALCODE_MODEL` and `LOCALCODE_URL`. Use a trusted Ollama server with structured JSON support.
- Supply one existing UTF-8 target. Use an empty file for a new implementation. Repeat `--context path` for supporting files. The tool sends the task, target and context to Ollama. The initial JSON input is capped at 12,000 bytes. For larger tasks see independent mode below.
- Repeat `--fixture path` for files needed only by the check. Files must be regular files under the current directory. Paths through symlinks are rejected.
- Put `--check` last, followed by a trusted program and its arguments. The tool runs it on a read-only copy of the named files inside Bubblewrap with a private network, temporary home and no inherited environment. It uses the system runtime and libraries. Tests that need other project files, installed project dependencies, or writable source directories may need to run separately after review.
- The first failed check sends up to 1,000 characters of diagnostics to Ollama for a single retry. Diagnostics can reveal fixture content. Keep secrets out of all files and checks. Invalid edits also get one retry. A second failure produces no patch.
- Without a check the tool only validates the edits and labels the patch untested. A passing check still requires review.

Run `python3 -B tools/test_localcode.py` from MdGeek to test the tool without contacting Ollama.

## Independent mode

Use this mode when you want localcode to investigate and implement a task across existing files. From the target Git project, choose the allowed paths, expected behavior and a trusted check. For example, for a library and a separate test project run

```bash
/home/ted/dev/MdGeek/tools/localcode --agent \
  'Normalize labels by trimming and lowercasing. Group unique nonblank labels in first-seen order.' \
  --url http://192.168.50.135:11434 \
  --scope Library/Labels.cs --scope Library/Groups.cs \
  --context Library/Library.csproj --context Tests \
  -o /tmp/labels.patch --nuget-cache --check dotnet test Tests
```

- Repeat `--scope` for editable files or directories. Repeat `--context` for read-only files or directories, including project files and tests. Read-only wins on overlap. Include all source dependencies for the check. Use `--fixture` for additional individual files outside those scopes that the model should not directly read.
- The tool takes the current working copies of Git-tracked source files, including uncommitted edits. It skips hidden paths, symlinks, common generated directories and files over 1 MiB. Supported extensions are listed in `inventory`. Total size is limited to 32 MiB per selection. The model can only edit existing files.
- Review the selected paths first. Source, task text, file names and failure diagnostics can reach the configured Ollama server. Generated code can read fixtures and print them during a check. Use synthetic data only. Exclude credentials, private records and sensitive fixtures.
- The model can list, search, read, edit and request the fixed check. Failed checks return diagnostics so it can retry. The default budget is 20 model calls. Set `--steps` between 1 and 100. A finish request requires a passing check on the latest edits. The tool only writes a patch, and refuses to publish it if inputs changed during the run.
- Checks run offline with a 45-second timeout per run. For .NET the tool mounts the SDK read-only and copies the selected files into a temporary writable build directory. Optional `--nuget-cache` exposes the entire local NuGet package directory read-only. Only enable it for trusted projects. All required packages must already be cached.
- Review the patch and run `git apply --check /tmp/labels.patch` before applying it. Run the full project tests after review. Passing a focused check alone does not establish correctness.
- Compare elapsed time, checks, retries, review and Codex usage against a similar Codex-only task. Ollama token counts measure local inference, not Codex tokens saved.
