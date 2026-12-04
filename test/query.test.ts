import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { test, vi } from "vitest";
import { loadRuntime } from "../src/adapters.js";
import lsp from "../src/index.js";
import { formatQueryResult } from "../src/query-result.js";
import { QUERY_OPERATIONS, type QueryInput, validatePosition, validateQuery } from "../src/query.js";
import { selectQueryRoute } from "../src/routes.js";
import { runQuery } from "../src/runner.js";
import { fixture } from "./lifecycle-support.js";
import { createMockContext, createMockPi } from "./support.js";

const definition = { operation: "definition", path: "main.go", line: 0, character: 8 } as const;
const query = (f: ReturnType<typeof fixture>, input: QueryInput = definition, timeout = 1000) =>
  f.track(runQuery(f.adapter, f.root, validateQuery(input), timeout, f.controller.signal, f.ctx, "lsp"));

for (const operation of QUERY_OPERATIONS) {
  test(`validates ${operation} arguments without allowing arbitrary methods`, () => {
    const args = operation === "workspaceSymbol" ? { query: "thing" } :
      operation === "documentSymbol" ? { path: "main.go" } : { path: "main.go", line: 0, character: 8 };
    assert.equal(validateQuery({ operation, ...args }).operation, operation);
  });
}

test("rejects invalid operation, argument combinations and UTF-16 positions", () => {
  for (const operation of ["rename", "workspace/executeCommand", "__proto__"]) {
    assert.throws(() => validateQuery({ ...definition, operation: operation as never }), /Unsupported/);
  }
  assert.throws(() => validateQuery({ ...definition, line: -1 }), /zero-based/);
  assert.throws(() => validateQuery({ ...definition, character: 0.3 }), /zero-based/);
  assert.throws(() => validateQuery({ ...definition, query: "unexpected" }), /only for workspaceSymbol/);
  assert.throws(() => validateQuery({ ...definition, operation: "documentSymbol" }), /does not accept a position/);
  assert.throws(() => validateQuery({ operation: "workspaceSymbol", path: "main.go", query: "foo" }), /does not accept path/);
  assert.throws(() => validateQuery({ ...definition, limit: 101 }), /between 1 and 100/);
  assert.throws(() => validatePosition("x😀x\r\nabc", { line: 0, character: 2 }), /surrogate/);
  assert.throws(() => validatePosition("x😀x\r\nabc", { line: 1, character: 4 }), /outside/);
  assert.doesNotThrow(() => validatePosition("x😀x\r\nabc", { line: 0, character: 3 }));
});

test("one configured route per query; ambiguity and path errors do not start a process", async () => {
  const f = fixture();
  try {
    const servers = [f.adapter, { ...f.adapter, name: "other" }];
    assert.throws(() => selectQueryRoute(f.root, servers, validateQuery(definition)), /Multiple LSP servers support/);
    assert.throws(() => selectQueryRoute(f.root, servers, validateQuery({ operation: "workspaceSymbol", query: "foo" })), /Multiple LSP servers configured/);
    assert.equal(selectQueryRoute(f.root, servers, validateQuery({ ...definition, server: "other" })).route.adapter.name, "other");
    await assert.rejects(query(f, { ...definition, path: "../outside.go" }), /outside/);
    await assert.rejects(query(f, { ...definition, line: 100 }), /outside the file/);
    assert.deepEqual(f.events(), []);
  } finally { await f.dispose(); }
});

test("normalizes definition links and hover; never applies server-initiated edits", async () => {
  const f = fixture();
  try {
    const result = await query(f);
    assert.match(result.content[0].text, /main\.go:1:9/);
    assert.deepEqual((result.details.items[0] as { range: unknown }).range, {
      start: { line: 0, character: 8 }, end: { line: 0, character: 9 },
    });
    assert.deepEqual(f.events().slice(-4).map(({ method }) => method), ["textDocument/didClose", "shutdown", "exit", "exited"]);
    const hover = await query(f, { ...definition, operation: "hover" });
    assert.match(hover.content[0].text, /\*\*fixture hover\*\*/);
    assert.equal(readFileSync(f.file, "utf8"), "package main\n");
    assert.ok(f.events().some((event) => (event as unknown as { error?: { code: number } }).error?.code === -32601));
    f.exited();
  } finally { await f.dispose(); }
});

test("references and workspace symbols are limited, and workspace requests never open a document", async () => {
  const f = fixture();
  try {
    const refs = await query(f, { ...definition, operation: "references", limit: 2 });
    assert.equal(refs.details.items.length, 2);
    assert.ok(refs.details.truncated);
    const firstRun = f.events().length;
    const symbols = await query(f, { operation: "workspaceSymbol", query: "thing", limit: 1 });
    assert.match(symbols.content[0].text, /thing0 — fixture:virtual:1:1/);
    assert.equal(symbols.details.items.length, 1);
    assert.ok(symbols.details.truncated);
    assert.deepEqual(f.events().slice(firstRun).map(({ method }) => method), ["ready", "initialize", "initialized", "workspace/symbol", "shutdown", "exit", "exited"]);
  } finally { await f.dispose(); }
});

test("nested document symbols and large hover results remain bounded in both outputs", () => {
  const uri = pathToFileURL(path.resolve("symbols.go")).href;
  const range = { start: { line: 0, character: 0 }, end: { line: 0, character: 3 } };
  const symbols = formatQueryResult("fixture", "documentSymbol", process.cwd(), uri, [
    { name: "parent", kind: 1, selectionRange: range, children: [{ name: "child", kind: 2, selectionRange: range }] },
  ], 2);
  assert.match(symbols.content[0].text, /parent — symbols.go:1:1\n  child — symbols.go:1:1/);
  const hover = formatQueryResult("fixture", "hover", process.cwd(), uri, { contents: "文".repeat(100_000) }, 25);
  assert.ok(hover.details.truncated);
  assert.ok(Buffer.byteLength(JSON.stringify(hover)) < 34 * 1024);
  const signature = formatQueryResult("fixture", "signatureHelp", process.cwd(), uri, {
    signatures: [{ label: "func add(x, y)" }], activeSignature: 0, activeParameter: 1,
  }, 25);
  assert.deepEqual(signature.details.items.map((item) => ({ ...item })), [
    { label: "func add(x, y)", documentation: undefined, active: true, activeParameter: 1 },
  ]);
});

test("unsupported operation is not sent; empty results are not an error", async () => {
  const f = fixture("lifecycle-empty-query");
  try {
    await assert.rejects(query(f, { ...definition, operation: "declaration" }), /does not advertise support for declaration/);
    assert.ok(!f.events().some(({ method }) => method.startsWith("textDocument/")));
    assert.match((await query(f)).content[0].text, /no results found/);
  } finally { await f.dispose(); }
});

for (const [scenario, error] of [["error", /intentional operation failure/], ["hang", /timed out/]] as const) {
  test(`${scenario}: closes the document and exits even without a successful result`, async () => {
    const f = fixture(`lifecycle-${scenario}-textDocument/definition`);
    try {
      await assert.rejects(query(f, definition, 700), error);
      assert.deepEqual(f.events().slice(-4).map(({ method }) => method), ["textDocument/didClose", "shutdown", "exit", "exited"]);
      f.exited();
    } finally { await f.dispose(); }
  });
}

test("tool filtering respects project trust and blocks execution of an excluded tool", async () => {
  const f = fixture();
  const server = { command: [f.adapter.defaultCommand.command, ...f.adapter.defaultCommand.args], extensions: [".go"] };
  const agentDir = path.join(f.root, "agent");
  const projectDir = path.join(f.root, ".pi");
  const config = path.join(agentDir, "pi-lsp.json");
  mkdirSync(agentDir);
  mkdirSync(projectDir);
  vi.stubEnv("PI_CODING_AGENT_DIR", agentDir);
  try {
    writeFileSync(config, JSON.stringify({ fixture: server }));
    assert.deepEqual(loadRuntime(f.root).enabledTools, ["lsp_diagnostics", "lsp_fix", "lsp_query"]);
    writeFileSync(config, JSON.stringify({ servers: { fixture: server }, tools: { exclude: ["lsp_query"] } }));
    writeFileSync(path.join(projectDir, "pi-lsp.json"), JSON.stringify({ servers: { fixture: server }, tools: { include: ["lsp_query"] } }));
    assert.deepEqual(loadRuntime(f.root, { projectTrusted: true }).enabledTools, ["lsp_query"]);
    const { ctx } = createMockContext({ cwd: f.root });
    const mock = createMockPi();
    lsp(mock.pi);
    for (const handler of mock.events.get("session_start") ?? []) await handler({}, ctx);
    assert.deepEqual(mock.getActiveTools(), ["read", "lsp_diagnostics", "lsp_fix"]);
    const tool = mock.tools.find(({ name }) => name === "lsp_query");
    assert.ok(tool);
    await assert.rejects(Promise.resolve(tool.execute("test", definition, undefined, undefined, ctx)), /disabled in pi-lsp.json/);
    assert.deepEqual(f.events(), []);
    for (const tools of [{ include: [], exclude: [] }, { include: ["unknown"] }]) {
      writeFileSync(config, JSON.stringify({ servers: { fixture: server }, tools }));
      assert.throws(() => loadRuntime(f.root), /tools/);
    }
  } finally {
    vi.unstubAllEnvs();
    await f.dispose();
  }
});

const usePyright = process.env.PI_LSP_TEST_PYRIGHT === "1";
test.skipIf(!usePyright)("Pyright smoke: Python definition, hover and references", async () => {
  const f = fixture();
  try {
    assert.equal(spawnSync("pyright", ["--version"], { encoding: "utf8" }).status, 0);
    const path = "example.py";
    writeFileSync(`${f.root}/${path}`, "def greet(name: str) -> str:\n    return name\n\ngreet('world')\n");
    const adapter = {
      ...f.adapter, name: "pyright", isSupportedFile: (file: string) => file.endsWith(".py"),
      languageIdFor: () => "python", defaultCommand: { command: "pyright-langserver", args: ["--stdio"] }, env: undefined,
    };
    for (const operation of ["definition", "hover", "references"] as const) {
      const start = performance.now();
      const result = await f.track(runQuery(adapter, f.root, validateQuery({ operation, path, line: 3, character: 1 }), 15_000, f.controller.signal, f.ctx, "lsp"));
      assert.match(result.content[0].text, operation === "hover" ? /greet\(name: str\)/ : /example\.py:1:5/);
      if (operation === "references") assert.match(result.content[0].text, /example\.py:4:1/);
      console.log(`Pyright ${operation}: ${Math.round(performance.now() - start)} ms`);
    }
  } finally { await f.dispose(); }
}, 50_000);
