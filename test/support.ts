import type { ExtensionAPI, ExtensionToolContext } from "@earendil-works/pi-coding-agent";

type Handler = (...args: unknown[]) => unknown;

export function createMockPi() {
  const tools: Array<{ name: string; execute: Handler }> = [];
  const commands = new Map<string, { handler: Handler }>();
  const events = new Map<string, Handler[]>();
  let active = ["read"];
  const pi = {
    registerTool(tool: (typeof tools)[number]) {
      tools.push(tool);
      active.push(tool.name);
    },
    registerCommand(name: string, command: { handler: Handler }) {
      commands.set(name, command);
    },
    on(name: string, handler: Handler) {
      const handlers = events.get(name) ?? [];
      handlers.push(handler);
      events.set(name, handlers);
    },
    getActiveTools: () => [...active],
    setActiveTools(names: string[]) { active = [...names]; },
  };
  return { pi: pi as unknown as ExtensionAPI, tools, commands, events, getActiveTools: pi.getActiveTools };
}

export function createMockContext(options: Partial<ExtensionToolContext> = {}) {
  const notifications: Array<{ message: string; level?: string }> = [];
  const statuses = new Map<string, string | undefined>();
  const ctx = {
    cwd: process.cwd(),
    mode: "print",
    isProjectTrusted: () => false,
    sessionManager: {},
    ui: {
      setStatus: (key: string, value?: string) => statuses.set(key, value),
      notify: (message: string, level?: string) => notifications.push({ message, level }),
    },
    ...options,
  } as unknown as ExtensionToolContext;
  return { ctx, notifications, statuses };
}
