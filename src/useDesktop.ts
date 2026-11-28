/**
 * 主窗口专用：响应托盘操作、同步托盘提示、注册全局快捷键。
 */
import { useEffect, useRef, useState } from "react";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { register, unregisterAll } from "@tauri-apps/plugin-global-shortcut";
import type { Hotkeys } from "./types";
import { useNow, useStore } from "./store";
import { useUi } from "./components/ui";
import { desktop } from "./storage";
import { EV, trayText } from "./desktop";
import { startSession } from "./sessionActions";

export type HotkeyErrors = Partial<Record<keyof Hotkeys, string>>;

/** 订阅 Tauri 事件，卸载时取消订阅 */
function useTauriEvent<T>(event: string, handler: (payload: T) => void) {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    if (!desktop.available) return;
    const off: Promise<UnlistenFn> = listen<T>(event, (e) => ref.current(e.payload));
    return () => void off.then((f) => f());
  }, [event]);
}

// 快捷键注册是异步的，串行执行，避免 StrictMode 下重复挂载时互相覆盖
let hotkeyChain: Promise<void> = Promise.resolve();

export function useDesktop({ onOffline }: { onOffline: () => void }) {
  const { db, update } = useStore();
  const { toast } = useUi();
  const [hotkeyErrors, setHotkeyErrors] = useState<HotkeyErrors>({});
  const [hoverTick, setHoverTick] = useState(0);
  const now = useNow(30_000);

  useTauriEvent<string>(EV.trayAction, (action) => {
    if (action === "offline") return onOffline();
    if (action !== "start") return;
    try {
      update((d) => void startSession(d));
      toast("开刷！祝你出神兜");
    } catch (e) {
      // 托盘操作没有其他反馈渠道，失败时打开主窗口提示
      desktop.mainShow().catch(() => {});
      toast(e instanceof Error ? e.message : String(e), "err");
    }
  });

  // ---------- 托盘 ----------
  useTauriEvent(EV.trayHover, () => setHoverTick((n) => n + 1));
  useEffect(() => {
    if (!desktop.available) return;
    const t = trayText(db);
    desktop.trayUpdate(t.status, t.tooltip, t.active).catch(() => {});
  }, [db, now, hoverTick]);

  // ---------- 全局快捷键 ----------
  const { quickAdd } = db.settings.hotkeys;
  useEffect(() => {
    if (!desktop.available) return;
    let cancelled = false;
    const actions: [keyof Hotkeys, string | null, () => Promise<void>][] = [
      ["quickAdd", quickAdd, () => desktop.mainToggle()],
    ];
    hotkeyChain = hotkeyChain.then(async () => {
      if (cancelled) return;
      await unregisterAll().catch(() => {});
      const errors: HotkeyErrors = {};
      for (const [key, accel, action] of actions) {
        if (!accel) continue;
        try {
          await register(accel, (e) => {
            if (e.state === "Pressed") action().catch(() => {});
          });
        } catch (e) {
          errors[key] = `注册失败，可能已被其他程序占用（${String(e)}）`;
        }
      }
      if (!cancelled) setHotkeyErrors(errors);
    });
    return () => {
      cancelled = true;
    };
  }, [quickAdd]);

  return { hotkeyErrors };
}
