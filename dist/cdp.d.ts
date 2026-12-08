export type CdpTarget = {
    id: string;
    type: string;
    title: string;
    url: string;
    webSocketDebuggerUrl: string;
    description?: string;
};
export declare class TimeoutError extends Error {
}
export declare function fetchJson<T>(url: string, timeoutMs: number): Promise<T>;
export declare function isVisible(t: CdpTarget): boolean;
export declare class CdpSession {
    private ws;
    private id;
    private pending;
    private listeners;
    private constructor();
    static connect(url: string, timeoutMs?: number): Promise<CdpSession>;
    send<T = any>(method: string, params?: object, timeoutMs?: number): Promise<T>;
    on(listener: (method: string, params: any) => void): void;
    close(): void;
}
