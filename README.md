# 🧠 pi-lsp — LSP Diagnostics, Fixes, and Navigation

[![Pi extension](https://img.shields.io/badge/Pi-extension-blue)](https://pi.dev) [![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](./LICENSE)

> **Experimental fork:** This project is a fork of [narumiruna/pi-extensions](https://github.com/narumiruna/pi-extensions), focused on pi-lsp and adding extra LSP capabilities such as hover. Full credit for the original project goes to [narumiruna](https://github.com/narumiruna).
>
> This is experimental work; issues and bugs remain and need polishing. For a smoother experience, please use the [original repository](https://github.com/narumiruna/pi-extensions).

Give Pi targeted Language Server Protocol diagnostics, source fixes, and read-only code navigation during an edit.
Configure language servers by command and file extension instead of relying on hard-coded language families.

## ✨ Features

- Configures language servers in JSON and routes files by extension.
- Runs multiple servers for the same file type when complementary diagnostics are useful.
- Exposes `lsp_diagnostics` for exact ranges, `lsp_fix` for source actions, and `lsp_query` for semantic lookup.
- Supports workspace roots, bounded discovery, per-call server overrides, and preview-or-write edits.
- Starts servers only for tool calls, shuts them down afterward, and shows activity only while they run.

## 📦 Install

Once this fork is on GitHub, install it from a tag or commit (replace `OWNER`, `REPO`, and `REF`):

```bash
pi install git:github.com/OWNER/REPO@REF
```

Use `pi -e git:github.com/OWNER/REPO@REF` to try it without adding it to your settings. Do not load this fork alongside upstream `@narumitw/pi-lsp`: they register the same diagnostics and fix tools.

To try a local checkout, install the package's dependencies, then run `pi -e .` from its root. Pi loads `src/index.ts`; neither Git nor local loading requires a prebuilt `dist`.
Pi extensions run with your user permissions.
Review extension source before installing it.

## 🚀 Quick start

Install at least one language server from the built-in catalog on `PATH`, then run `/lsp` to check command availability.
The agent can call `lsp_diagnostics` for targeted diagnostics, `lsp_fix` for supported source actions, and `lsp_query` for definitions, references, and other read-only queries.

## 🎯 When to use pi-lsp

Use pi-lsp when a language server can answer a targeted question about the files being edited faster than the project's authoritative checks.
It is most useful when:

- a full-project lint or typecheck is slow, but only a few files need intermediate feedback;
- exact diagnostic ranges and severity are easier to act on than CLI output;
- a server provides a useful source action such as `source.fixAll` or `source.organizeImports`;
- a multi-language repository benefits from one configurable diagnostics interface.

First document the repository's authoritative format, lint, typecheck, build, and test commands in `AGENTS.md`.
Use pi-lsp for intermediate feedback, then run those authoritative commands before declaring the task complete.
If the repository checks are already fast and reliable, pi-lsp may add little value.

A practical workflow is:

1. Call `lsp_diagnostics` when targeted feedback is useful.
2. Optionally call `lsp_fix` for a server-supported source action.
3. Run the repository's authoritative validation commands before completion.
4. Use pre-commit hooks and CI as the final enforcement layer.

## ⚙️ Settings

Without a settings file, pi-lsp uses its [built-in server catalog](./docs/settings.md#built-in-servers).
Install the language-server commands you need on `PATH`; pi-lsp never downloads them and starts a server only for a matching tool call.
Diagnostics skips unavailable default commands, but an explicitly selected or custom-configured missing command is an error.

Configuration uses the trusted project's `<workspace>/.pi/pi-lsp.json`, then the user file `~/.pi/agent/pi-lsp.json`, then the built-in catalog.
A custom configuration replaces the entire server map rather than merging with the defaults.
For example, this file selects only Ruff:

```json
{
  "ruff": {
    "command": ["ruff", "server"],
    "extensions": [".py", ".pyi"]
  }
}
```

Set `"enabled": false` on an individual server to exclude it from all LSP tools; omitted or `true` means enabled. Disabled entries may omit their other settings. This applies to servers in the custom configuration, which still replaces the built-in catalog.

Optionally, a server can override the LSP language ID sent for an extension:

```json
{
  "example": {
    "command": ["example-lsp"],
    "extensions": [".md", ".txt"],
    "languageIds": { ".md": "md" }
  }
}
```

`extensions` selects files; `languageIds` only changes the ID sent to that server. For each file, pi-lsp uses the server override if present, otherwise its built-in mapping (such as `.md` → `markdown`), or finally the extension without the dot. Keys may omit the leading dot, and IDs must be non-empty strings.

Project settings come only from the trusted Pi session workspace; a tool's `root` does not authorize another directory's settings.
Server commands run with Pi's permissions and inherit its environment.

Read the [settings reference](./docs/settings.md) for the complete catalog, installation examples, global timeout, server options, multi-server configurations, and legacy migration.

## ⚠️ Tool changes

Use project formatters or shell commands for formatting workflows; there is no `lsp_format` tool.

## 🛠️ Tools

### `lsp_diagnostics`

Run diagnostics through configured servers.

For all three tools, `root` defaults to the active session working directory, including after a session switch.
Relative roots resolve against that directory; absolute roots remain unchanged.

Parameters:

- `paths?`: files or directories to check.
  Defaults to the workspace root.
- `root?`: workspace root.
  Defaults to the active session working directory.
- `limit?`: maximum files to open per selected server.
- `server?`: configured server name, or an array of names.
  Defaults to all matching servers.

### `lsp_fix`

Apply source fixes or import organization through a configured server that matches its extension.
If multiple servers match, pass `server` explicitly.

Parameters:

- `path`: file to fix.
- `root?`: workspace root.
  Defaults to the active session working directory.
- `kind?`: source action kind.
  Defaults to `source.fixAll`.
- `write?`: write fixed text back to the file.
  Defaults to false.
- `server?`: optional configured server name.

### `lsp_query`

Ask one configured server for read-only semantic information. Supported operations depend on the server's advertised capabilities. A lint server such as Ruff is not a substitute for a Python navigation server such as Pyright.

| Operation | Required arguments beyond `operation` |
| --- | --- |
| `definition`, `declaration`, `typeDefinition`, `implementation`, `references`, `hover`, `signatureHelp` | `path`, `line`, `character` |
| `documentSymbol` | `path` |
| `workspaceSymbol` | `query` (search text) |

`line` and `character` are zero-based, with `character` measured in UTF-16 code units. The human-readable `path:line:column` output is one-based; structured ranges are zero-based. Document paths must be inside `root`; returned locations may point outside it, for example into dependencies. `references` includes the declaration when the server returns it.

Pass `server` if several servers match the file extension, or if several are configured for `workspaceSymbol`. `limit` defaults to 25 and accepts 1–100; long fields and the total output are also capped. No rename, arbitrary requests, or file edits are exposed through this tool.

```json
{ "operation": "definition", "path": "src/example.py", "line": 12, "character": 8, "server": "pyright" }
```

## 🛑 Cancellation and shutdown

Pi LSP loads its client only when a tool call is ready to start a server. Pi registers the tools and checks which to expose at session startup.
Cancellation before the client finishes loading prevents the server from starting. Once started, cancellation stops the current server and prevents further diagnostics routes or fix writes.
Session shutdown, replacement, and reload cancel and await all LSP calls owned by that session before teardown completes, including calls waiting for the client to load and partially initialized servers.
Other sessions retain their own calls, even when they share a headless UI.
A completed write is not rolled back if cancellation arrives during subsequent server shutdown.

Status cleanup is best effort and cannot bypass process cleanup or replace an operation's result or error.
A server-cleanup failure is reported when there is no earlier operation failure.

## 💬 Commands

Run `/lsp` to show config-enabled tools, configured server commands, and their availability on `PATH` in TUI or RPC mode. This does not start servers.
Arguments are ignored for compatibility.
Print and JSON modes do not display its notification output.

## 🔒 Security and privacy

pi-lsp starts configured language-server commands with your user permissions.
User config is trusted input, and project config is used only when Pi trusts the current project.
Review every configured command, argument, environment value, and initialization option before using it.
A server process inherits Pi's environment and receives any `servers[].env` overrides.

## 🚧 Limitations

- Diagnostics are not injected continuously; the agent must call `lsp_diagnostics`.
- Language servers start and stop for each tool call, so pi-lsp does not keep an editor-like incremental session.
- Queries use the file saved on disk and the selected server's capabilities. A query starts its own server and may incur indexing time. Semantic rename is not supported.
- A clean LSP result does not replace the repository's formatter, linter, type checker, build, or tests.
- This project has not demonstrated through benchmarks that LSP improves agent task success, latency, or tool use.
- Overlapping calls share one activity status; one completion can clear another call's indicator.
- Fix writes do not participate in Pi's shared file-mutation queue. Avoid concurrent edits to the same file.
- Diagnostics and fix previews are returned in full without an output-size bound. Keep requests targeted.

This guidance is informed by [Eric Traut's comment on LSP integration for coding agents](https://github.com/openai/codex/issues/8745#issuecomment-3713058579).
The comment notes that repository-native checks may already provide much of the useful verification.

## Development validation

Set `TMPFSDIR` to a dedicated temporary filesystem, then run `sh scripts/validate-isolated.sh` with Node, pnpm, and Pi on `PATH`. This runs type checking, the test suite, and Pi smoke tests from a disposable checkout without changing your Pi installation. Set `PI_LSP_TEST_PYRIGHT=1` to include the Pyright navigation test (requires `pyright` and `pyright-langserver` on `PATH`).

## 🗂️ Package layout

```text
pi-lsp-advanced/
├── src/                               # Authoritative implementation and helpers
│   ├── index.ts                       # Thin Pi entrypoint
│   └── pi-lsp.ts                      # Tool definitions and registration
├── dist/                              # Optional generated runtime (not used by Pi's manifest)
├── scripts/build-runtime.mjs          # Runtime builder
├── docs/                              # Published reference documentation
└── test/                              # Behavior and lifecycle coverage
```

The generated runtime is built from `src/index.ts` and does not import back into `src`.

## 🔎 Keywords

Pi extension, Pi Coding Agent, Language Server Protocol, LSP diagnostics, code actions, source fixes, configurable language servers, TypeScript Pi package.

## 📄 License

MIT.
See [`LICENSE`](./LICENSE).
