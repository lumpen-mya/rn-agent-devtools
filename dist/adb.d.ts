export type AdbOptions = {
    serial?: string;
};
export declare function adb(args: string[], opts?: AdbOptions, encoding?: BufferEncoding | "buffer"): Promise<string>;
export declare function adbBuffer(args: string[], opts?: AdbOptions): Promise<Buffer>;
export type DevtoolsSocket = {
    /** abstract socket name without the leading @ */
    socket: string;
    pid: number | null;
    /** package / process name, `chrome` for Chrome itself */
    app: string;
    kind: "webview" | "chrome";
};
/** Parse `/proc/net/unix` for DevTools sockets. Pure, exported for tests. */
export declare function parseDevtoolsSockets(procNetUnix: string): {
    socket: string;
    pid: number | null;
    kind: "webview" | "chrome";
}[];
/** Parse `ps -A -o PID,NAME` output into pid → process name. */
export declare function parsePs(ps: string): Map<number, string>;
export declare function listDevtoolsSockets(opts?: AdbOptions): Promise<DevtoolsSocket[]>;
/** Forward an abstract socket to a free local TCP port. */
export declare function forward(socket: string, opts?: AdbOptions): Promise<number>;
export declare function removeForward(port: number, opts?: AdbOptions): Promise<void>;
/**
 * Android freezes cached background processes; their DevTools socket then
 * accepts connections but never answers. Launching the app resumes it.
 */
export declare function bringToFront(pkg: string, opts?: AdbOptions): Promise<void>;
export declare function screencap(opts?: AdbOptions): Promise<Buffer>;
/** Parse `adb devices` into serials that are ready (state "device"). */
export declare function parseDevices(out: string): {
    ready: string[];
    other: string[];
};
/** Serials to search: the given one, $ANDROID_SERIAL, or every ready device. */
export declare function resolveSerials(serial?: string): Promise<string[]>;
