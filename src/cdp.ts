import WebSocket from "ws";

export type CdpTarget = {
  id: string;
  type: string;
  title: string;
  url: string;
  webSocketDebuggerUrl: string;
  description?: string;
};

export class TimeoutError extends Error {}

export async function fetchJson<T>(url: string, timeoutMs: number): Promise<T> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    return (await res.json()) as T;
  } catch (e: any) {
    if (e.name === "AbortError")
      throw new TimeoutError(`no answer from ${url} within ${timeoutMs}ms`);
    throw e;
  } finally {
    clearTimeout(t);
  }
}

export function isVisible(t: CdpTarget): boolean {
  try {
    return !!JSON.parse(t.description || "{}").visible;
  } catch {
    return false;
  }
}

type Pending = { resolve: (v: any) => void; reject: (e: Error) => void };

export class CdpSession {
  private id = 0;
  private pending = new Map<number, Pending>();
  private listeners: ((method: string, params: any) => void)[] = [];

  private constructor(private ws: WebSocket) {
    ws.on("message", (data) => {
      const msg = JSON.parse(data.toString());
      if (msg.id != null) {
        const p = this.pending.get(msg.id);
        if (!p) return;
        this.pending.delete(msg.id);
        if (msg.error) p.reject(new Error(msg.error.message));
        else p.resolve(msg.result);
      } else if (msg.method) {
        for (const l of this.listeners) l(msg.method, msg.params);
      }
    });
    ws.on("close", () => {
      for (const p of this.pending.values())
        p.reject(new Error("DevTools connection closed"));
      this.pending.clear();
    });
  }

  static connect(url: string, timeoutMs = 5000): Promise<CdpSession> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url, { perMessageDeflate: false });
      const t = setTimeout(() => {
        ws.terminate();
        reject(new TimeoutError(`could not open ${url} within ${timeoutMs}ms`));
      }, timeoutMs);
      ws.once("open", () => {
        clearTimeout(t);
        resolve(new CdpSession(ws));
      });
      ws.once("error", (e) => {
        clearTimeout(t);
        reject(e);
      });
    });
  }

  send<T = any>(
    method: string,
    params: object = {},
    timeoutMs = 10000,
  ): Promise<T> {
    const id = ++this.id;
    return new Promise<T>((resolve, reject) => {
      const t = setTimeout(() => {
        this.pending.delete(id);
        reject(new TimeoutError(`${method} timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (v) => (clearTimeout(t), resolve(v)),
        reject: (e) => (clearTimeout(t), reject(e)),
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  on(listener: (method: string, params: any) => void) {
    this.listeners.push(listener);
  }

  close() {
    this.ws.close();
  }
}
