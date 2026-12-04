import type { LspPosition } from "./types.js";

const operations = {
  definition: ["textDocument/definition", "definitionProvider"],
  declaration: ["textDocument/declaration", "declarationProvider"],
  typeDefinition: ["textDocument/typeDefinition", "typeDefinitionProvider"],
  implementation: ["textDocument/implementation", "implementationProvider"],
  references: ["textDocument/references", "referencesProvider"],
  hover: ["textDocument/hover", "hoverProvider"],
  documentSymbol: ["textDocument/documentSymbol", "documentSymbolProvider"],
  workspaceSymbol: ["workspace/symbol", "workspaceSymbolProvider"],
  signatureHelp: ["textDocument/signatureHelp", "signatureHelpProvider"],
} as const;

export type QueryOperation = keyof typeof operations;
export const QUERY_OPERATIONS = Object.keys(operations) as QueryOperation[];
export const DEFAULT_QUERY_LIMIT = 25;
export const MAX_QUERY_LIMIT = 100;

export function queryProtocol(operation: QueryOperation) {
  if (!Object.hasOwn(operations, operation)) throw new Error(`Unsupported lsp_query operation: ${operation}`);
  return operations[operation];
}

interface QueryOptions {
  root?: string;
  server?: string;
  limit?: number;
}

export interface QueryInput extends QueryOptions {
  operation: QueryOperation;
  path?: string;
  line?: number;
  character?: number;
  query?: string;
}

type PositionOperation = Exclude<QueryOperation, "workspaceSymbol" | "documentSymbol">;
export type Query = QueryOptions & (
  | { operation: "workspaceSymbol"; query: string }
  | { operation: "documentSymbol"; path: string }
  | { operation: PositionOperation; path: string; position: LspPosition }
);

export function validateQuery(input: QueryInput): Query {
  const { operation, root, server, limit, path, line, character, query } = input;
  queryProtocol(operation);
  if (limit !== undefined && !(Number.isInteger(limit) && limit >= 1 && limit <= MAX_QUERY_LIMIT)) {
    throw new Error(`lsp_query limit must be an integer between 1 and ${MAX_QUERY_LIMIT}.`);
  }
  if (server !== undefined && !server.trim()) throw new Error("LSP server parameter must not be blank.");
  const options = { root, server, limit };
  if (operation === "workspaceSymbol") {
    if (typeof query !== "string" || query.length > 1024 || path !== undefined || line !== undefined || character !== undefined) {
      throw new Error("workspaceSymbol requires a query string (up to 1024 characters) and does not accept path or position.");
    }
    return { ...options, operation, query };
  }
  if (query !== undefined) throw new Error("The query parameter is only for workspaceSymbol.");
  if (typeof path !== "string" || !path.trim()) throw new Error(`${operation} requires a file path.`);
  if (operation === "documentSymbol") {
    if (line !== undefined || character !== undefined) throw new Error("documentSymbol does not accept a position.");
    return { ...options, operation, path };
  }
  if (!isCoordinate(line) || !isCoordinate(character)) {
    throw new Error(`${operation} requires zero-based integer line and UTF-16 character coordinates.`);
  }
  return { ...options, operation, path, position: { line, character } };
}

export function isCoordinate(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 0x7fffffff;
}

export function validatePosition(text: string, { line, character }: LspPosition) {
  const target = text.split(/\r\n|\n|\r/)[line];
  if (target === undefined || character > target.length) {
    throw new Error("lsp_query position is outside the file. Use zero-based UTF-16 coordinates.");
  }
  const offset = target.charCodeAt(character);
  const previous = target.charCodeAt(character - 1);
  if (offset >= 0xdc00 && offset <= 0xdfff && previous >= 0xd800 && previous <= 0xdbff) {
    throw new Error("lsp_query position splits a UTF-16 surrogate pair.");
  }
}

export function queryParams(query: Query, uri: string) {
  if (query.operation === "workspaceSymbol") return { query: query.query };
  const textDocument = { uri };
  if (query.operation === "documentSymbol") return { textDocument };
  const position = query.position;
  return query.operation === "references"
    ? { textDocument, position, context: { includeDeclaration: true } }
    : { textDocument, position };
}
