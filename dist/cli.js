import { spawn } from "node:child_process";
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { formatSummary, summarizeBuildLog } from "./build.js";
import { capture, compare } from "./screen.js";
import { collectConsole, domOutline, evaluate, insetsReport, listTargets, screenshot, withPage, } from "./webview.js";
const HELP = `rn-agent-devtools — React Native debugging tools for coding agents (and humans)

WebView (Android, over adb):
  webview targets                      apps with a debuggable WebView and their pages
  webview eval <js>                    evaluate JS in the page, print the JSON result
  webview console [--wait ms] [--level error]
                                       stored console messages + anything logged during --wait (default 1000)
  webview dom [--max n] [--selector s] [--boxes]
                                       compact outline of what is on screen
  webview insets                       env(safe-area-inset-*), injected CSS vars, viewport, color scheme
  webview screenshot -o file.png [--full]

  options: --app <package|pid> --page <index|url-part> --serial <adb serial> --no-wake

Screens:
  screen capture android|ios -o file.png [--serial s] [--udid u]
  screen compare a.png b.png [-o side-by-side.png] [--width n] [--threshold 0.1]
                                       diff % and the vertical bands that differ

Native builds:
  build summarize [file|-] [--max n] [--json] [--tail n]
  build run [--max n] -- <command ...>   run a build and print only the summary

Agents:
  mcp                                  run as an MCP server over stdio
  install-skill [--project]            copy the Claude Code skill to ~/.claude/skills (or ./.claude/skills)
`;
export function parseArgs(argv) {
    const pos = [];
    const flags = {};
    const dd = argv.indexOf("--");
    const rest = dd >= 0 ? argv.slice(dd + 1) : [];
    const args = dd >= 0 ? argv.slice(0, dd) : argv;
    const BOOL = new Set([
        "json",
        "full",
        "boxes",
        "no-wake",
        "project",
        "help",
        "h",
    ]);
    for (let i = 0; i < args.length; i++) {
        const a = args[i];
        if (a.startsWith("--") || (a.startsWith("-") && a.length === 2)) {
            const name = a.replace(/^--?/, "");
            const [k, v] = name.split("=", 2);
            if (v !== undefined)
                flags[k] = v;
            else if (BOOL.has(k))
                flags[k] = true;
            else
                flags[k] = args[++i] ?? "";
        }
        else
            pos.push(a);
    }
    return { pos, flags, rest };
}
const str = (f, k) => typeof f[k] === "string" ? f[k] : undefined;
const num = (f, k) => str(f, k) ? Number(str(f, k)) : undefined;
function wvOpts(f) {
    return {
        app: str(f, "app"),
        page: str(f, "page"),
        serial: str(f, "serial"),
        wake: !f["no-wake"],
    };
}
async function readInput(file) {
    if (file && file !== "-")
        return readFile(file, "utf8");
    const chunks = [];
    for await (const c of process.stdin)
        chunks.push(c);
    return Buffer.concat(chunks).toString("utf8");
}
function print(v) {
    process.stdout.write((typeof v === "string" ? v : JSON.stringify(v, null, 2)) + "\n");
}
async function webview(sub, args, f) {
    const o = wvOpts(f);
    switch (sub) {
        case "targets": {
            const apps = await listTargets(o);
            if (f.json)
                return print(apps);
            if (!apps.length)
                return print("no debuggable WebView found");
            for (const a of apps) {
                print(`${a.app} (pid ${a.pid})${a.note ? ` — ${a.note}` : ""}`);
                for (const p of a.pages)
                    print(`  [${p.index}]${p.visible ? " *" : "  "} ${p.title} — ${p.url}`);
            }
            return;
        }
        case "eval":
            if (!args[0])
                throw new Error("usage: webview eval <js>");
            return withPage(o, async ({ session, note }) => {
                if (note)
                    console.error(note);
                print((await evaluate(session, args.join(" "))) ?? "undefined");
            });
        case "console":
            return withPage(o, async ({ session, note }) => {
                if (note)
                    console.error(note);
                const entries = await collectConsole(session, num(f, "wait") ?? 1000, str(f, "level"));
                if (f.json)
                    return print(entries);
                if (!entries.length)
                    return print("(no console messages)");
                for (const e of entries)
                    print(`${e.level.padEnd(9)} ${e.count > 1 ? `×${e.count} ` : ""}${e.text}${e.source ? `  (${e.source})` : ""}`);
            });
        case "dom":
            return withPage(o, async ({ session, note }) => {
                if (note)
                    console.error(note);
                print(await domOutline(session, {
                    maxChars: num(f, "max"),
                    selector: str(f, "selector"),
                    boxes: !!f.boxes,
                }));
            });
        case "insets":
            return withPage(o, async ({ session, note }) => {
                if (note)
                    console.error(note);
                print(await insetsReport(session));
            });
        case "screenshot": {
            const out = str(f, "o") ?? str(f, "out");
            if (!out)
                throw new Error("usage: webview screenshot -o file.png");
            return withPage(o, async ({ session, note }) => {
                if (note)
                    console.error(note);
                await writeFile(out, await screenshot(session, !!f.full));
                print(resolve(out));
            });
        }
        default:
            throw new Error(`unknown webview command "${sub ?? ""}"\n\n${HELP}`);
    }
}
async function screen(sub, args, f) {
    if (sub === "capture") {
        const platform = args[0];
        const out = str(f, "o") ?? str(f, "out");
        if ((platform !== "android" && platform !== "ios") || !out)
            throw new Error("usage: screen capture android|ios -o file.png");
        await writeFile(out, await capture(platform, {
            serial: str(f, "serial"),
            udid: str(f, "udid"),
        }));
        return print(resolve(out));
    }
    if (sub === "compare") {
        const [a, b] = args;
        if (!a || !b)
            throw new Error("usage: screen compare a.png b.png [-o out.png]");
        const r = compare(await readFile(a), await readFile(b), {
            width: num(f, "width"),
            threshold: num(f, "threshold"),
        });
        const out = str(f, "o") ?? str(f, "out");
        if (out)
            await writeFile(out, r.sideBySide);
        const { sideBySide, ...rest } = r;
        if (f.json)
            return print({ ...rest, sideBySide: out ? resolve(out) : null });
        print(`${r.changedPct}% of pixels differ (compared at ${r.width}x${r.height}; a ${r.sizes.a.join("x")}, b ${r.sizes.b.join("x")})`);
        for (const g of r.regions)
            print(`  y ${g.fromPct}%–${g.toPct}% (${g.fromY}–${g.toY}px): ${g.changedPct}% changed`);
        if (out)
            print(`side by side (a | b | diff): ${resolve(out)}`);
        return;
    }
    throw new Error(`unknown screen command "${sub ?? ""}"`);
}
async function runAndCapture(cmd) {
    return new Promise((res) => {
        const child = spawn(cmd[0], cmd.slice(1), {
            stdio: ["ignore", "pipe", "pipe"],
            shell: process.platform === "win32",
        });
        const chunks = [];
        child.stdout.on("data", (d) => chunks.push(d));
        child.stderr.on("data", (d) => chunks.push(d));
        child.on("error", (e) => res({ code: 127, log: String(e) }));
        child.on("close", (code) => res({ code: code ?? 1, log: Buffer.concat(chunks).toString("utf8") }));
    });
}
function tail(log, n) {
    return log.trimEnd().split("\n").slice(-n).join("\n");
}
async function build(sub, args, f, rest) {
    let log;
    let code = 0;
    if (sub === "summarize")
        log = await readInput(args[0]);
    else if (sub === "run") {
        if (!rest.length)
            throw new Error("usage: build run -- <command ...>");
        ({ code, log } = await runAndCapture(rest));
    }
    else
        throw new Error(`unknown build command "${sub ?? ""}"`);
    const s = summarizeBuildLog(log, { maxIssues: num(f, "max") });
    if (sub === "run" && code !== 0)
        s.failed = true;
    if (f.json)
        print(s);
    else {
        print(formatSummary(s));
        if (num(f, "tail"))
            print(`--- last ${num(f, "tail")} lines ---\n${tail(log, num(f, "tail"))}`);
    }
    if (sub === "run")
        process.exitCode = code;
}
async function installSkill(f) {
    const here = dirname(fileURLToPath(import.meta.url));
    const src = join(here, "..", "skills", "rn-agent-devtools");
    const base = f.project
        ? join(process.cwd(), ".claude", "skills")
        : join(homedir(), ".claude", "skills");
    const dest = join(base, "rn-agent-devtools");
    await mkdir(base, { recursive: true });
    await cp(src, dest, { recursive: true });
    print(`installed skill → ${dest}`);
}
export async function main(argv = process.argv.slice(2)) {
    const { pos, flags, rest } = parseArgs(argv);
    const [cmd, sub, ...args] = pos;
    if (!cmd || flags.help || flags.h)
        return print(HELP);
    switch (cmd) {
        case "webview":
            return webview(sub, args, flags);
        case "screen":
            return screen(sub, args, flags);
        case "build":
            return build(sub, args, flags, rest);
        case "mcp":
            return (await import("./mcp.js")).runMcp();
        case "install-skill":
            return installSkill(flags);
        default:
            throw new Error(`unknown command "${cmd}"\n\n${HELP}`);
    }
}
