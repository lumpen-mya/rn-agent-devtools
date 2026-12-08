import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { formatSummary, summarizeBuildLog } from "./build.js";
import { capture, compare } from "./screen.js";
import {
  collectConsole,
  domOutline,
  evaluate,
  insetsReport,
  listTargets,
  screenshot,
  withPage,
} from "./webview.js";

const target = {
  app: z
    .string()
    .optional()
    .describe("package name or pid; default: the only/visible WebView app"),
  page: z
    .string()
    .optional()
    .describe("page index or URL substring; default: the visible page"),
  serial: z.string().optional().describe("adb device serial"),
};

const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });
const json = (v: unknown) => text(JSON.stringify(v, null, 2));

async function onPage<T>(
  a: { app?: string; page?: string; serial?: string },
  fn: Parameters<typeof withPage<T>>[1],
) {
  return withPage<T>({ app: a.app, page: a.page, serial: a.serial }, fn);
}

export async function runMcp() {
  const server = new McpServer({ name: "rn-agent-devtools", version: "0.1.0" });

  server.registerTool(
    "webview_targets",
    {
      description:
        "List Android apps with a debuggable WebView and their pages (* = visible).",
      inputSchema: { serial: target.serial },
    },
    async ({ serial }) => json(await listTargets({ serial })),
  );

  server.registerTool(
    "webview_eval",
    {
      description:
        "Evaluate a JS expression inside the WebView page and return the JSON value. Promises are awaited.",
      inputSchema: { ...target, expression: z.string() },
    },
    async (a) =>
      onPage(a, async ({ session }) =>
        json(await evaluate(session, a.expression)),
      ),
  );

  server.registerTool(
    "webview_console",
    {
      description:
        "Console messages and uncaught exceptions from the WebView page (stored ones + those logged during waitMs).",
      inputSchema: { ...target, waitMs: z.number().optional(), level: z.string().optional().describe('keep only levels containing this, e.g. "error"') },
    },
    async (a) =>
      onPage(a, async ({ session }) => {
        const entries = await collectConsole(session, a.waitMs ?? 1000, a.level);
        return text(
          entries
            .map(
              (e) => `${e.level} ${e.count > 1 ? `×${e.count} ` : ""}${e.text}${e.source ? ` (${e.source})` : ""}`,
            )
            .join("\n") || "(no console messages)",
        );
      }),
  );

  server.registerTool(
    "webview_dom",
    {
      description:
        "Compact outline of the visible DOM: headings, links, buttons, inputs, fixed/sticky elements and text. boxes adds x,y,w,h.",
      inputSchema: {
        ...target,
        maxChars: z.number().optional(),
        selector: z.string().optional(),
        boxes: z.boolean().optional(),
      },
    },
    async (a) =>
      onPage(a, async ({ session }) => text(await domOutline(session, a))),
  );

  server.registerTool(
    "webview_insets",
    {
      description:
        "Safe-area diagnostics: env(safe-area-inset-*) as the WebView sees it, injected CSS variables, viewport, and color-scheme state.",
      inputSchema: target,
    },
    async (a) =>
      onPage(a, async ({ session }) => json(await insetsReport(session))),
  );

  server.registerTool(
    "webview_screenshot",
    {
      description:
        "Screenshot the WebView page to a PNG file and return its path.",
      inputSchema: {
        ...target,
        path: z.string(),
        fullPage: z.boolean().optional(),
      },
    },
    async (a) =>
      onPage(a, async ({ session }) => {
        await writeFile(a.path, await screenshot(session, a.fullPage));
        return text(resolve(a.path));
      }),
  );

  server.registerTool(
    "screen_capture",
    {
      description:
        "Screenshot the whole device screen (Android emulator/device via adb, or booted iOS simulator) to a PNG file.",
      inputSchema: {
        platform: z.enum(["android", "ios"]),
        path: z.string(),
        serial: z.string().optional(),
        udid: z.string().optional(),
      },
    },
    async (a) => {
      await writeFile(a.path, await capture(a.platform, a));
      return text(resolve(a.path));
    },
  );

  server.registerTool(
    "screen_compare",
    {
      description:
        "Compare two screenshots (e.g. iOS vs Android, before vs after) at a common width. Returns diff % and the vertical bands that differ; optionally writes a | b | diff side by side.",
      inputSchema: {
        a: z.string(),
        b: z.string(),
        outPath: z.string().optional(),
        width: z.number().optional(),
        threshold: z.number().optional(),
      },
    },
    async (a) => {
      const r = compare(await readFile(a.a), await readFile(a.b), a);
      if (a.outPath) await writeFile(a.outPath, r.sideBySide);
      const { sideBySide, ...rest } = r;
      return json({
        ...rest,
        sideBySide: a.outPath ? resolve(a.outPath) : null,
      });
    },
  );

  server.registerTool(
    "build_summarize",
    {
      description:
        "Summarize a Gradle / xcodebuild / CocoaPods / Metro log file into the failing tasks and errors with file:line.",
      inputSchema: { path: z.string(), maxIssues: z.number().optional() },
    },
    async (a) =>
      text(
        formatSummary(
          summarizeBuildLog(await readFile(a.path, "utf8"), {
            maxIssues: a.maxIssues,
          }),
        ),
      ),
  );

  await server.connect(new StdioServerTransport());
}
