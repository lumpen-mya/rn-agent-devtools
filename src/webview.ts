import {
  resolveSerials,
  bringToFront,
  forward,
  listDevtoolsSockets,
  removeForward,
  type DevtoolsSocket,
} from "./adb.js";
import {
  CdpSession,
  TimeoutError,
  fetchJson,
  isVisible,
  type CdpTarget,
} from "./cdp.js";

export type WebViewOptions = {
  serial?: string;
  /** package name, pid, or substring of either. Default: the only WebView app, else the first with a visible page. */
  app?: string;
  /** page index (from `targets`) or URL substring. Default: the visible page. */
  page?: string;
  /** Launch the app to the foreground if its WebView does not answer (Android freezes background apps). Default true. */
  wake?: boolean;
};

export type PageInfo = {
  index: number;
  title: string;
  url: string;
  visible: boolean;
};
export type AppTargets = {
  serial: string;
  app: string;
  pid: number | null;
  socket: string;
  pages: PageInfo[];
  note?: string;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function loadPages(
  sock: DevtoolsSocket,
  opts: WebViewOptions,
  port: number,
): Promise<{ targets: CdpTarget[]; note?: string }> {
  const url = `http://127.0.0.1:${port}/json/list`;
  try {
    return { targets: await fetchJson<CdpTarget[]>(url, 3000) };
  } catch (e) {
    if (
      !(e instanceof TimeoutError) ||
      opts.wake === false ||
      sock.kind !== "webview"
    )
      throw e;
    await bringToFront(sock.app, opts);
    await sleep(1500);
    return {
      targets: await fetchJson<CdpTarget[]>(url, 5000),
      note: `${sock.app} was frozen in the background; brought it to the foreground.`,
    };
  }
}

function toPages(targets: CdpTarget[]): PageInfo[] {
  return targets
    .filter((t) => t.type === "page")
    .map((t, index) => ({
      index,
      title: t.title,
      url: t.url,
      visible: isVisible(t),
    }));
}

function matchApp(s: DevtoolsSocket, q: string) {
  return s.app === q || String(s.pid) === q || s.app.includes(q);
}

type Sock = DevtoolsSocket & { serial: string };

/** WebView DevTools sockets on every selected device. */
async function webviewSockets(opts: WebViewOptions): Promise<Sock[]> {
  const out: Sock[] = [];
  for (const serial of await resolveSerials(opts.serial)) {
    for (const s of await listDevtoolsSockets({ serial })) if (s.kind === "webview") out.push({ ...s, serial });
  }
  return out;
}

/** All apps with a debuggable WebView and their pages. */
export async function listTargets(opts: WebViewOptions = {}): Promise<AppTargets[]> {
  const sockets = (await webviewSockets(opts)).filter((s) => !opts.app || matchApp(s, opts.app));
  const out: AppTargets[] = [];
  for (const s of sockets) {
    const o = { ...opts, serial: s.serial };
    const port = await forward(s.socket, o);
    const base = { app: s.app, pid: s.pid, socket: s.socket, serial: s.serial };
    try {
      const { targets, note } = await loadPages(s, o, port);
      out.push({ ...base, pages: toPages(targets), note });
    } catch (e: any) {
      out.push({ ...base, pages: [], note: `unreachable: ${e.message}` });
    } finally {
      await removeForward(port, o);
    }
  }
  return out;
}

export type PageContext = {
  app: string;
  serial: string;
  page: PageInfo;
  session: CdpSession;
  note?: string;
};

/** Open a DevTools session on the selected WebView page, run `fn`, then clean up. */
export async function withPage<T>(opts: WebViewOptions, fn: (ctx: PageContext) => Promise<T>): Promise<T> {
  const all = await webviewSockets(opts);
  if (!all.length) {
    throw new Error(
      "No debuggable WebView found. Is the app running, and is WebView debugging on? " +
        "(react-native-webview: webviewDebuggingEnabled, or WebView.setWebContentsDebuggingEnabled(true); debug builds usually have it.)",
    );
  }
  const candidates = opts.app ? all.filter((s) => matchApp(s, opts.app!)) : all;
  if (!candidates.length) {
    throw new Error(`No WebView app matches "${opts.app}". Found: ${all.map((s) => s.app).join(", ")}`);
  }

  // Find the page first; errors from `fn` itself must not trigger a retry on another app.
  const problems: string[] = [];
  let chosen: { sock: Sock; port: number; target: CdpTarget; pages: CdpTarget[]; note?: string } | undefined;
  let fallback: typeof chosen;
  for (const sock of candidates) {
    const o = { ...opts, serial: sock.serial };
    const port = await forward(sock.socket, o);
    try {
      const { targets, note } = await loadPages(sock, o, port);
      const pages = targets.filter((t) => t.type === "page");
      const target = pickPage(pages, opts.page);
      if (!target) {
        problems.push(`${sock.app}: no page matches "${opts.page ?? "visible"}"`);
      } else if (opts.page != null || isVisible(target)) {
        chosen = { sock, port, target, pages, note };
        break;
      } else if (!fallback) {
        fallback = { sock, port, target, pages, note };
        continue; // keep the forward open; it may be used
      }
    } catch (e: any) {
      problems.push(`${sock.app}: ${e.message}`);
    }
    await removeForward(port, o);
  }
  if (chosen && fallback && fallback.port !== chosen.port) await removeForward(fallback.port, { serial: fallback.sock.serial });
  chosen ??= fallback;
  if (!chosen) throw new Error(problems.join("\n") || "No WebView page found");

  const { sock, port, target, pages, note } = chosen;
  try {
    const wsUrl = target.webSocketDebuggerUrl.replace(/ws:\/\/[^/]+/, `ws://127.0.0.1:${port}`);
    const session = await CdpSession.connect(wsUrl);
    try {
      const page = toPages(pages).find((p) => pages[p.index] === target)!;
      return await fn({ app: sock.app, serial: sock.serial, page, session, note });
    } finally {
      session.close();
    }
  } finally {
    await removeForward(port, { serial: sock.serial });
  }
}

export function pickPage(
  pages: CdpTarget[],
  q?: string,
): CdpTarget | undefined {
  if (q == null) return pages.find(isVisible) ?? pages[0];
  if (/^\d+$/.test(q)) return pages[Number(q)];
  return pages.find((p) => p.url.includes(q) || p.title.includes(q));
}

export async function evaluate(
  session: CdpSession,
  expression: string,
): Promise<unknown> {
  const r = await session.send("Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise: true,
    userGesture: true,
  });
  if (r.exceptionDetails) {
    const d = r.exceptionDetails;
    throw new Error(`page threw: ${d.exception?.description ?? d.text}`);
  }
  return (
    r.result?.value ??
    (r.result?.type === "undefined" ? undefined : r.result?.description)
  );
}

export type ConsoleEntry = {
  level: string;
  text: string;
  source?: string;
  /** identical messages are folded into one entry */
  count: number;
};

function formatArg(a: any): string {
  if (a.type === "string") return a.value;
  if (a.value !== undefined) return JSON.stringify(a.value);
  if (a.preview?.properties) {
    const inner = a.preview.properties
      .map((p: any) => `${p.name}: ${p.value}`)
      .join(", ");
    return a.subtype === "array" ? `[${inner}]` : `{${inner}}`;
  }
  return a.description ?? a.type;
}

/**
 * Console messages already stored by the page (replayed when the Runtime
 * domain is enabled) plus anything logged during `waitMs`.
 */
/** Drop `%c` style arguments: `console.log('%cHi', 'color:red')` → `Hi`. */
function formatArgs(args: any[]): string {
  const first = args[0];
  if (first?.type === "string" && first.value.includes("%c")) {
    const styles = (first.value.match(/%c/g) || []).length;
    return [first.value.replace(/%c/g, ""), ...args.slice(1 + styles).map(formatArg)].join(" ").trim();
  }
  return args.map(formatArg).join(" ");
}

export function foldConsole(entries: Omit<ConsoleEntry, "count">[]): ConsoleEntry[] {
  const byKey = new Map<string, ConsoleEntry>();
  for (const e of entries) {
    const key = `${e.level}\u0000${e.text}\u0000${e.source ?? ""}`;
    const hit = byKey.get(key);
    if (hit) hit.count++;
    else byKey.set(key, { ...e, count: 1 });
  }
  return [...byKey.values()];
}

/**
 * Console messages already stored by the page (replayed when the Runtime
 * domain is enabled) plus anything logged during `waitMs`. Identical messages
 * are folded; `level` keeps entries whose level contains it (e.g. "error").
 */
export async function collectConsole(
  session: CdpSession,
  waitMs = 1000,
  level?: string,
): Promise<ConsoleEntry[]> {
  const raw: Omit<ConsoleEntry, "count">[] = [];
  session.on((method, p) => {
    if (method === "Runtime.consoleAPICalled") {
      const frame = p.stackTrace?.callFrames?.[0];
      raw.push({
        level: p.type,
        text: formatArgs(p.args),
        source: frame ? `${frame.url}:${frame.lineNumber + 1}` : undefined,
      });
    } else if (method === "Runtime.exceptionThrown") {
      const d = p.exceptionDetails;
      raw.push({
        level: "exception",
        text: d.exception?.description ?? d.text,
        source: d.url ? `${d.url}:${d.lineNumber + 1}` : undefined,
      });
    } else if (method === "Log.entryAdded") {
      const e = p.entry;
      raw.push({ level: `${e.source}:${e.level}`, text: e.text, source: e.url });
    }
  });
  await session.send("Runtime.enable");
  await session.send("Log.enable").catch(() => {});
  await sleep(waitMs);
  const folded = foldConsole(raw);
  return level ? folded.filter((e) => e.level.includes(level) || (level === "error" && e.level === "exception")) : folded;
}

/** In-page script: compact, indented outline of what is on screen. */
const OUTLINE = (
  maxChars: number,
  withBoxes: boolean,
  rootSelector: string | null,
) => {
  const SKIP = new Set([
    "SCRIPT",
    "STYLE",
    "NOSCRIPT",
    "TEMPLATE",
    "META",
    "LINK",
    "HEAD",
  ]);
  const lines: string[] = [];
  let size = 0;
  let truncated = false;
  const box = (el: Element) => {
    if (!withBoxes) return "";
    const r = el.getBoundingClientRect();
    return ` @${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}x${Math.round(r.height)}`;
  };
  const push = (depth: number, s: string) => {
    if (truncated) return;
    const line = "  ".repeat(Math.min(depth, 12)) + s;
    if (size + line.length > maxChars) {
      truncated = true;
      return;
    }
    size += line.length + 1;
    lines.push(line);
  };
  const label = (el: Element) => {
    const tag = el.tagName.toLowerCase();
    const id = el.id ? `#${el.id}` : "";
    const testId = el.getAttribute("data-testid");
    const role = el.getAttribute("role");
    const aria = el.getAttribute("aria-label");
    let extra = "";
    if (tag === "a")
      extra = ` href=${(el as HTMLAnchorElement).getAttribute("href")}`;
    if (tag === "img") extra = ` alt="${(el as HTMLImageElement).alt}"`;
    if (tag === "input" || tag === "textarea" || tag === "select") {
      const i = el as HTMLInputElement;
      extra = ` type=${i.type} value="${i.value}"${i.placeholder ? ` placeholder="${i.placeholder}"` : ""}`;
    }
    return `<${tag}${id}${testId ? ` testid=${testId}` : ""}${role ? ` role=${role}` : ""}${aria ? ` aria="${aria}"` : ""}${extra}>`;
  };
  const INTERESTING =
    /^(H[1-6]|A|BUTTON|INPUT|TEXTAREA|SELECT|IMG|LABEL|NAV|HEADER|FOOTER|MAIN|DIALOG|FORM|UL|OL|LI|TABLE|SECTION|ARTICLE)$/;
  const walk = (node: Node, depth: number) => {
    if (truncated) return;
    if (node.nodeType === 3) {
      const t = (node.textContent || "").replace(/\s+/g, " ").trim();
      if (t)
        push(
          depth,
          JSON.stringify(t.length > 120 ? t.slice(0, 117) + "..." : t),
        );
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as Element;
    if (SKIP.has(el.tagName)) return;
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden") return;
    const show =
      INTERESTING.test(el.tagName) ||
      el.id ||
      el.hasAttribute("data-testid") ||
      el.hasAttribute("role") ||
      cs.position === "fixed" ||
      cs.position === "sticky";
    if (show)
      push(
        depth,
        label(el) +
          (cs.position === "fixed" || cs.position === "sticky"
            ? ` [${cs.position}]`
            : "") +
          box(el),
      );
    for (const c of Array.from(el.childNodes))
      walk(c, show ? depth + 1 : depth);
  };
  const root = rootSelector
    ? document.querySelector(rootSelector)
    : document.body;
  if (!root) return `no element matches ${rootSelector}`;
  walk(root, 0);
  const head = `${document.title} — ${location.href} — viewport ${innerWidth}x${innerHeight} @${devicePixelRatio}x, scrollY ${Math.round(scrollY)}`;
  return [
    head,
    ...lines,
    ...(truncated
      ? [`… truncated at ${maxChars} chars (use --max or --selector)`]
      : []),
  ].join("\n");
};

export async function domOutline(
  session: CdpSession,
  opts: { maxChars?: number; boxes?: boolean; selector?: string } = {},
) {
  const expr = `(${OUTLINE.toString()})(${opts.maxChars ?? 6000}, ${!!opts.boxes}, ${JSON.stringify(opts.selector ?? null)})`;
  return String(await evaluate(session, expr));
}

/** Safe-area and theme diagnostics: env() values vs. injected CSS variables. */
const INSETS = () => {
  const probe = document.createElement("div");
  probe.style.cssText =
    "position:fixed;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top,-1px) env(safe-area-inset-right,-1px) env(safe-area-inset-bottom,-1px) env(safe-area-inset-left,-1px)";
  document.documentElement.appendChild(probe);
  const cs = getComputedStyle(probe);
  const env = {
    top: cs.paddingTop,
    right: cs.paddingRight,
    bottom: cs.paddingBottom,
    left: cs.paddingLeft,
  };
  probe.remove();
  const root = getComputedStyle(document.documentElement);
  const vars: Record<string, string> = {};
  for (const name of Array.from(root)) {
    if (/safe|inset|sa[tblr]$/i.test(name) && name.startsWith("--"))
      vars[name] = root.getPropertyValue(name).trim();
  }
  const html = document.documentElement;
  return {
    envSafeAreaInset: env,
    cssVariables: vars,
    viewport: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio },
    viewportMeta:
      document.querySelector("meta[name=viewport]")?.getAttribute("content") ??
      null,
    colorScheme: {
      prefersDark: matchMedia("(prefers-color-scheme: dark)").matches,
      htmlClass: html.className,
      dataTheme: html.getAttribute("data-theme"),
      computedColorScheme: root.colorScheme,
      htmlBackground: root.backgroundColor,
      bodyBackground: document.body
        ? getComputedStyle(document.body).backgroundColor
        : null,
    },
  };
};

export async function insetsReport(session: CdpSession) {
  return evaluate(session, `(${INSETS.toString()})()`);
}

export async function screenshot(
  session: CdpSession,
  fullPage = false,
): Promise<Buffer> {
  const params: any = { format: "png" };
  if (fullPage) {
    const m = await session.send("Page.getLayoutMetrics");
    const s = m.cssContentSize ?? m.contentSize;
    params.clip = { x: 0, y: 0, width: s.width, height: s.height, scale: 1 };
    params.captureBeyondViewport = true;
  }
  const r = await session.send("Page.captureScreenshot", params, 20000);
  return Buffer.from(r.data, "base64");
}
