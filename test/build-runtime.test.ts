import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { DefaultResourceLoader, SettingsManager } from "@earendil-works/pi-coding-agent";
import { test } from "vitest";
import { buildRuntime, publishRuntime, validateEagerGraph } from "../scripts/build-runtime.mjs";

const packageRoot = path.resolve(import.meta.dirname, "..");

test("generated runtime preserves lazy loading and loads in Pi", async () => {
  const root = await mkdtemp(path.join(packageRoot, ".pi-lsp-build-test-"));
  try {
    const outputDirectory = path.join(root, "out");
    const metadata = await buildRuntime({ outputDirectory });
    const { eagerInputs } = validateEagerGraph(metadata);
    assert.ok(![...eagerInputs].some((input) => input.endsWith("/lsp-client.ts")));
    const loader = new DefaultResourceLoader({
      cwd: root,
      agentDir: path.join(root, "agent"),
      settingsManager: SettingsManager.inMemory({}),
      additionalExtensionPaths: [path.join(outputDirectory, "index.ts")],
    });
    await loader.reload();
    const loaded = loader.getExtensions();
    assert.deepEqual(loaded.errors, []);
    const [extension] = loaded.extensions;
    assert.ok(extension?.commands.has("lsp"));
    assert.ok(extension?.handlers.has("session_start"));
    assert.ok(extension?.handlers.has("session_shutdown"));
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});

test("runtime publishing restores the previous output if the replacement fails", async () => {
  const root = await mkdtemp(path.join(packageRoot, ".pi-lsp-build-test-"));
  try {
    const output = path.join(root, "output");
    await buildRuntime({ outputDirectory: output });
    const staging = path.join(root, "missing");
    await assert.rejects(publishRuntime(staging, output), /ENOENT/);
    await writeFile(path.join(output, "index.ts"), "restored", { flag: "r+" });
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});
