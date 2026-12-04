import path from "node:path";
import { fileURLToPath } from "node:url";
import { isCoordinate, type QueryOperation } from "./query.js";

const OUTPUT_BYTES = 32 * 1024;
const FIELD_LIMIT = 4000;

type RecordValue = Record<string, unknown>;
const object = (value: unknown): RecordValue | undefined =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? (value as RecordValue) : undefined;

function position(value: unknown) {
  const { line, character } = object(value) ?? {};
  return isCoordinate(line) && isCoordinate(character) ? { line, character } : undefined;
}

function range(value: unknown) {
  const start = position(object(value)?.start);
  const end = position(object(value)?.end);
  return start && end ? { start, end } : undefined;
}

function* symbols(value: unknown, hierarchical: boolean): Generator<{ value: unknown; depth: number }> {
  if (!Array.isArray(value)) return;
  const stack = [{ items: value, index: 0 }];
  while (stack.length) {
    const frame = stack[stack.length - 1];
    if (frame.index === frame.items.length) {
      stack.pop();
      continue;
    }
    const item: unknown = frame.items[frame.index++];
    yield { value: item, depth: stack.length - 1 };
    const children = object(item)?.children;
    if (hierarchical && Array.isArray(children) && children.length) stack.push({ items: children, index: 0 });
  }
}

export function formatQueryResult(
  server: string,
  operation: QueryOperation,
  root: string,
  uri: string | undefined,
  response: unknown,
  limit: number,
) {
  const items: object[] = [];
  const lines: string[] = [];
  let truncated = false;
  let bytes = 0;
  let hadEntries = false;
  function text(value: unknown) {
    if (typeof value !== "string") return undefined;
    if (value.length <= FIELD_LIMIT) return value;
    truncated = true;
    return `${value.slice(0, FIELD_LIMIT)}…`;
  }
  function location(value: unknown, fallbackUri?: string) {
    const entry = object(value);
    const rawUri = entry?.targetUri ?? entry?.uri ?? fallbackUri;
    if (typeof rawUri !== "string" || !rawUri) return undefined;
    let displayPath = rawUri;
    try {
      const file = fileURLToPath(rawUri);
      const relative = path.relative(root, file);
      displayPath = relative && !relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative)
        ? relative
        : file;
    } catch {
      // Keep non-file or unconvertible URIs as opaque strings, never open them.
    }
    const selection = range(entry?.targetSelectionRange ?? entry?.selectionRange ?? entry?.range);
    return {
      uri: text(rawUri),
      path: text(displayPath),
      range: selection,
      targetRange: range(entry?.targetRange),
      originSelectionRange: range(entry?.originSelectionRange),
    };
  }
  function cite(loc: NonNullable<ReturnType<typeof location>>) {
    const start = loc.range?.start;
    return start ? `${loc.path}:${start.line + 1}:${start.character + 1}` : loc.path ?? "";
  }
  function add(item: object, line: string) {
    const cost = Buffer.byteLength(JSON.stringify(item)) + Buffer.byteLength(line) + 4;
    if (items.length >= limit || bytes + cost > OUTPUT_BYTES) {
      truncated = true;
      return false;
    }
    bytes += cost;
    items.push(item);
    lines.push(line);
    return true;
  }
  function documentation(value: unknown) {
    if (typeof value === "string") return { kind: "plaintext", value: text(value) };
    const entry = object(value);
    if (typeof entry?.value !== "string") return undefined;
    return {
      kind: entry.kind === "markdown" ? "markdown" : "plaintext",
      language: text(entry.language),
      value: text(entry.value),
    };
  }

  if (operation === "hover") {
    const hover = object(response);
    const contents = hover?.contents;
    for (const value of Array.isArray(contents) ? contents : contents == null ? [] : [contents]) {
      hadEntries = true;
      const doc = documentation(value);
      if (!doc?.value) continue;
      const line = doc.language ? `\`\`\`${doc.language}\n${doc.value}\n\`\`\`` : doc.value;
      if (!add({ ...doc, range: range(hover?.range) }, line)) break;
    }
  } else if (operation === "signatureHelp") {
    const help = object(response);
    const signatures = Array.isArray(help?.signatures) ? help.signatures : [];
    for (const [index, raw] of signatures.entries()) {
      hadEntries = true;
      const signature = object(raw);
      const label = text(signature?.label);
      if (!label) continue;
      const doc = documentation(signature?.documentation);
      const active = index === (help?.activeSignature ?? 0);
      const activeParameter = signature?.activeParameter ?? help?.activeParameter;
      const line = `${active ? "* " : ""}${label}${doc?.value ? `\n${doc.value}` : ""}`;
      if (!add({ label, documentation: doc, active, activeParameter: isCoordinate(activeParameter) ? activeParameter : undefined }, line)) break;
    }
  } else if (operation === "documentSymbol" || operation === "workspaceSymbol") {
    for (const { value, depth } of symbols(response, operation === "documentSymbol")) {
      hadEntries = true;
      const entry = object(value);
      const name = text(entry?.name);
      const loc = location(entry?.location ?? entry, operation === "documentSymbol" ? uri : undefined);
      if (!name || !loc) continue;
      const kind = isCoordinate(entry?.kind) ? entry.kind : undefined;
      const containerName = text(entry?.containerName);
      if (!add({ name, kind, containerName, depth, location: loc }, `${"  ".repeat(Math.min(depth, 10))}${name} — ${cite(loc)}`)) break;
    }
  } else {
    for (const value of Array.isArray(response) ? response : response == null ? [] : [response]) {
      hadEntries = true;
      const loc = location(value);
      if (loc?.range && !add(loc, cite(loc))) break;
    }
  }

  const heading = `${server} LSP ${operation}`;
  const message = lines.length
    ? `${heading}:\n\n${lines.join(operation === "hover" || operation === "signatureHelp" ? "\n\n" : "\n")}`
    : `${heading}: ${hadEntries ? "no displayable results" : "no results found"}.`;
  return {
    content: [{ type: "text" as const, text: `${message}${truncated ? "\n\n[Results truncated.]" : ""}` }],
    details: { server, operation, items, truncated },
  };
}
