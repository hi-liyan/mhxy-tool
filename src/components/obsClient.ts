/**
 * 轻量级 OBS WebSocket v5 客户端（纯浏览器原生 WebSocket + Web Crypto，零依赖）。
 * 仅用于本地 `127.0.0.1` 读取 OBS 场景列表与画面截图，不接触游戏进程或内存。
 */

export interface ObsConfig {
  url: string;
  password: string;
}

export interface ObsSceneItem {
  name: string;
  isCurrent: boolean;
  thumbDataUrl: string;
}

const OBS_CFG_KEY = "xuanzhi-obs-ws-config";
export const DEFAULT_OBS_CONFIG: ObsConfig = {
  url: "ws://127.0.0.1:4455",
  password: "",
};

export function loadObsConfig(): ObsConfig {
  try {
    const raw = localStorage.getItem(OBS_CFG_KEY);
    if (!raw) return DEFAULT_OBS_CONFIG;
    const parsed = JSON.parse(raw) as Partial<ObsConfig>;
    return {
      url: typeof parsed.url === "string" && parsed.url.trim() ? parsed.url.trim() : DEFAULT_OBS_CONFIG.url,
      password: typeof parsed.password === "string" ? parsed.password : "",
    };
  } catch {
    return DEFAULT_OBS_CONFIG;
  }
}

export function saveObsConfig(cfg: ObsConfig): void {
  try {
    localStorage.setItem(OBS_CFG_KEY, JSON.stringify({ url: cfg.url.trim(), password: cfg.password }));
  } catch {
    // 忽略存储限制
  }
}

async function sha256Base64(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const u8 = new Uint8Array(digest);
  let bin = "";
  for (let i = 0; i < u8.length; i++) {
    bin += String.fromCharCode(u8[i]);
  }
  return btoa(bin);
}

interface PendingReq {
  resolve: (data: Record<string, unknown>) => void;
  reject: (err: Error) => void;
  timer: number;
}

export class ObsWsClient {
  private ws: WebSocket;
  private reqSeq = 0;
  private pending = new Map<string, PendingReq>();
  private closed = false;

  private constructor(ws: WebSocket) {
    this.ws = ws;
  }

  static async connect(url: string, password: string, timeoutMs = 5000): Promise<ObsWsClient> {
    const trimmed = url.trim();
    if (!trimmed.startsWith("ws://") && !trimmed.startsWith("wss://")) {
      throw new Error("OBS 地址需以 ws:// 或 wss:// 开头（如 ws://127.0.0.1:4455）");
    }
    return new Promise<ObsWsClient>((resolve, reject) => {
      let settled = false;
      let ws: WebSocket;
      try {
        ws = new WebSocket(trimmed);
      } catch (e) {
        reject(new Error(`连接地址无效：${e instanceof Error ? e.message : String(e)}`));
        return;
      }
      const client = new ObsWsClient(ws);
      const timer = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          client.close();
          reject(new Error("连接 OBS 超时，请确认已在 OBS 开启「工具 → WebSocket 服务器设置」"));
        }
      }, timeoutMs);

      const fail = (msg: string) => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          client.close();
          reject(new Error(msg));
        }
      };

      ws.onerror = () => fail("无法连接到 OBS WebSocket，请确认 OBS 已启动且端口正确");
      ws.onclose = () => {
        client.closed = true;
        for (const p of client.pending.values()) {
          window.clearTimeout(p.timer);
          p.reject(new Error("OBS 连接已断开"));
        }
        client.pending.clear();
        if (!settled) fail("OBS 连接已关闭（请检查密码是否正确）");
      };
      ws.onmessage = async (ev) => {
        if (typeof ev.data !== "string") return;
        let msg: { op: number; d?: Record<string, unknown> };
        try {
          msg = JSON.parse(ev.data) as { op: number; d?: Record<string, unknown> };
        } catch {
          return;
        }
        if (msg.op === 0 && msg.d) {
          // Hello -> Identify
          const auth = msg.d.authentication as { challenge?: string; salt?: string } | undefined;
          const identify: Record<string, unknown> = {
            rpcVersion: 1,
            eventSubscriptions: 0,
          };
          if (auth?.challenge && auth?.salt) {
            if (!password) {
              fail("OBS 已启用密码验证，请先填写 WebSocket 密码");
              return;
            }
            const secret = await sha256Base64(password + auth.salt);
            identify.authentication = await sha256Base64(secret + auth.challenge);
          }
          ws.send(JSON.stringify({ op: 1, d: identify }));
        } else if (msg.op === 2) {
          // Identified
          if (!settled) {
            settled = true;
            window.clearTimeout(timer);
            resolve(client);
          }
        } else if (msg.op === 7 && msg.d) {
          // RequestResponse
          const reqId = String(msg.d.requestId ?? "");
          const entry = client.pending.get(reqId);
          if (!entry) return;
          client.pending.delete(reqId);
          window.clearTimeout(entry.timer);
          const status = msg.d.requestStatus as { result?: boolean; comment?: string } | undefined;
          if (status?.result) {
            entry.resolve((msg.d.responseData as Record<string, unknown>) ?? {});
          } else {
            entry.reject(new Error(status?.comment || "OBS 请求失败"));
          }
        }
      };
    });
  }

  get isOpen(): boolean {
    return !this.closed && this.ws.readyState === WebSocket.OPEN;
  }

  request(requestType: string, requestData?: Record<string, unknown>, timeoutMs = 4000): Promise<Record<string, unknown>> {
    if (!this.isOpen) {
      return Promise.reject(new Error("OBS 连接已断开"));
    }
    const requestId = `xz-${++this.reqSeq}`;
    return new Promise((resolve, reject) => {
      const timer = window.setTimeout(() => {
        this.pending.delete(requestId);
        reject(new Error(`OBS 请求超时：${requestType}`));
      }, timeoutMs);
      this.pending.set(requestId, { resolve, reject, timer });
      this.ws.send(
        JSON.stringify({
          op: 6,
          d: {
            requestType,
            requestId,
            requestData,
          },
        }),
      );
    });
  }

  async listScenesWithThumbs(): Promise<ObsSceneItem[]> {
    const data = await this.request("GetSceneList");
    const current = typeof data.currentProgramSceneName === "string" ? data.currentProgramSceneName : "";
    const rawScenes = Array.isArray(data.scenes) ? data.scenes : [];
    const names: string[] = [];
    for (const s of rawScenes) {
      if (s && typeof s === "object" && typeof (s as { sceneName?: unknown }).sceneName === "string") {
        names.push((s as { sceneName: string }).sceneName);
      }
    }
    names.sort((a, b) => {
      const aCur = a === current ? 0 : 1;
      const bCur = b === current ? 0 : 1;
      if (aCur !== bCur) return aCur - bCur;
      const aGame = /梦幻|XYQ/i.test(a) ? 0 : 1;
      const bGame = /梦幻|XYQ/i.test(b) ? 0 : 1;
      if (aGame !== bGame) return aGame - bGame;
      return a.localeCompare(b, "zh-CN");
    });

    const items: ObsSceneItem[] = [];
    for (const name of names.slice(0, 18)) {
      let thumbDataUrl = "";
      try {
        thumbDataUrl = await this.getSourceScreenshot(name, 320, 180);
      } catch {
        // 单个场景无缩略图时仍允许选中
      }
      items.push({ name, isCurrent: name === current, thumbDataUrl });
    }
    return items;
  }

  async getSourceScreenshot(sourceName: string, width?: number, height?: number): Promise<string> {
    const req: Record<string, unknown> = {
      sourceName,
      imageFormat: "jpg",
      imageCompressionQuality: width ? 65 : 85,
    };
    if (width) req.imageWidth = width;
    if (height) req.imageHeight = height;
    const res = await this.request("GetSourceScreenshot", req);
    const imgData = typeof res.imageData === "string" ? res.imageData : "";
    if (!imgData) throw new Error("OBS 未返回画面数据");
    return imgData.startsWith("data:") ? imgData : `data:image/jpeg;base64,${imgData}`;
  }

  close(): void {
    this.closed = true;
    for (const p of this.pending.values()) {
      window.clearTimeout(p.timer);
      p.reject(new Error("OBS 连接已关闭"));
    }
    this.pending.clear();
    try {
      this.ws.close();
    } catch {
      // 忽略关闭异常
    }
  }
}
