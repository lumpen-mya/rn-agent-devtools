import { CdpSession, type CdpTarget } from "./cdp.js";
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
/** All apps with a debuggable WebView and their pages. */
export declare function listTargets(opts?: WebViewOptions): Promise<AppTargets[]>;
export type PageContext = {
    app: string;
    serial: string;
    page: PageInfo;
    session: CdpSession;
    note?: string;
};
/** Open a DevTools session on the selected WebView page, run `fn`, then clean up. */
export declare function withPage<T>(opts: WebViewOptions, fn: (ctx: PageContext) => Promise<T>): Promise<T>;
export declare function pickPage(pages: CdpTarget[], q?: string): CdpTarget | undefined;
export declare function evaluate(session: CdpSession, expression: string): Promise<unknown>;
export type ConsoleEntry = {
    level: string;
    text: string;
    source?: string;
    /** identical messages are folded into one entry */
    count: number;
};
export declare function foldConsole(entries: Omit<ConsoleEntry, "count">[]): ConsoleEntry[];
/**
 * Console messages already stored by the page (replayed when the Runtime
 * domain is enabled) plus anything logged during `waitMs`. Identical messages
 * are folded; `level` keeps entries whose level contains it (e.g. "error").
 */
export declare function collectConsole(session: CdpSession, waitMs?: number, level?: string): Promise<ConsoleEntry[]>;
export declare function domOutline(session: CdpSession, opts?: {
    maxChars?: number;
    boxes?: boolean;
    selector?: string;
}): Promise<string>;
export declare function insetsReport(session: CdpSession): Promise<unknown>;
export declare function screenshot(session: CdpSession, fullPage?: boolean): Promise<Buffer>;
