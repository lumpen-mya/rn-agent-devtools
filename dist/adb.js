import { execFile } from "node:child_process";
import { promisify } from "node:util";
const exec = promisify(execFile);
export async function adb(args, opts = {}, encoding = "utf8") {
    const full = opts.serial ? ["-s", opts.serial, ...args] : args;
    try {
        const { stdout } = await exec("adb", full, {
            encoding: encoding,
            maxBuffer: 64 * 1024 * 1024,
        });
        return stdout;
    }
    catch (e) {
        if (e.code === "ENOENT")
            throw new Error("adb not found. Install Android platform-tools and put adb on PATH.");
        throw new Error(`adb ${full.join(" ")} failed: ${(e.stderr || e.message || "").toString().trim()}`);
    }
}
export async function adbBuffer(args, opts = {}) {
    const full = opts.serial ? ["-s", opts.serial, ...args] : args;
    const { stdout } = await exec("adb", full, {
        encoding: "buffer",
        maxBuffer: 64 * 1024 * 1024,
    });
    return stdout;
}
/** Parse `/proc/net/unix` for DevTools sockets. Pure, exported for tests. */
export function parseDevtoolsSockets(procNetUnix) {
    const seen = new Set();
    const out = [];
    for (const m of procNetUnix.matchAll(/@((webview_devtools_remote|chrome_devtools_remote)(?:_(\d+))?)\s*$/gm)) {
        const socket = m[1];
        if (seen.has(socket))
            continue;
        seen.add(socket);
        out.push({
            socket,
            pid: m[3] ? Number(m[3]) : null,
            kind: m[2] === "chrome_devtools_remote" ? "chrome" : "webview",
        });
    }
    return out;
}
/** Parse `ps -A -o PID,NAME` output into pid → process name. */
export function parsePs(ps) {
    const map = new Map();
    for (const line of ps.split("\n")) {
        const m = line.trim().match(/^(\d+)\s+(\S+)$/);
        if (m)
            map.set(Number(m[1]), m[2]);
    }
    return map;
}
export async function listDevtoolsSockets(opts = {}) {
    const [unix, ps] = await Promise.all([
        adb(["shell", "cat", "/proc/net/unix"], opts),
        adb(["shell", "ps", "-A", "-o", "PID,NAME"], opts),
    ]);
    const names = parsePs(ps);
    return parseDevtoolsSockets(unix).map((s) => ({
        ...s,
        app: s.kind === "chrome"
            ? "chrome"
            : (s.pid != null && names.get(s.pid)) || `pid:${s.pid}`,
    }));
}
/** Forward an abstract socket to a free local TCP port. */
export async function forward(socket, opts = {}) {
    const out = await adb(["forward", "tcp:0", `localabstract:${socket}`], opts);
    const port = Number(out.trim());
    if (!port)
        throw new Error(`adb forward returned no port: ${out}`);
    return port;
}
export async function removeForward(port, opts = {}) {
    await adb(["forward", "--remove", `tcp:${port}`], opts).catch(() => { });
}
/**
 * Android freezes cached background processes; their DevTools socket then
 * accepts connections but never answers. Launching the app resumes it.
 */
export async function bringToFront(pkg, opts = {}) {
    await adb([
        "shell",
        "monkey",
        "-p",
        pkg,
        "-c",
        "android.intent.category.LAUNCHER",
        "1",
    ], opts);
}
export async function screencap(opts = {}) {
    return adbBuffer(["exec-out", "screencap", "-p"], opts);
}
/** Parse `adb devices` into serials that are ready (state "device"). */
export function parseDevices(out) {
    const ready = [];
    const other = [];
    for (const line of out.split('\n').slice(1)) {
        const [serial, state] = line.trim().split(/\s+/);
        if (!serial)
            continue;
        (state === 'device' ? ready : other).push(state === 'device' ? serial : `${serial} (${state})`);
    }
    return { ready, other };
}
/** Serials to search: the given one, $ANDROID_SERIAL, or every ready device. */
export async function resolveSerials(serial) {
    const s = serial ?? process.env.ANDROID_SERIAL;
    if (s)
        return [s];
    const { ready, other } = parseDevices(await adb(['devices']));
    if (!ready.length) {
        throw new Error(`No Android device ready.${other.length ? ` Found: ${other.join(', ')} — accept the USB debugging prompt.` : ' Start an emulator or connect a device.'}`);
    }
    return ready;
}
