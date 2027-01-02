import React from "react";
import ReactDOM from "react-dom/client";
import { MotionConfig } from "motion/react";
import App from "./App";
import { CixinOverlay } from "./components/CixinOverlay";
import { XiangyaoOverlay } from "./components/XiangyaoOverlay";
import { XiangyaoProvider } from "./components/XiangyaoProvider";
import { ZhuaguiOverlay } from "./components/ZhuaguiOverlay";
import { StoreProvider } from "./store";
import { UiProvider } from "./components/ui";
import { ZhuaguiProvider } from "./components/ZhuaguiProvider";
import "./styles.css";
import { customTitlebar, platform } from "./platform";

document.documentElement.classList.add(`platform-${platform}`);
if (customTitlebar) document.documentElement.classList.add("has-titlebar");

// 滚动条属于容器本身，Tauri 会把它当成背景去拖动窗口。
// 在捕获阶段识别「按在滚动条上」，阻止事件继续传到 Tauri 的拖动监听（不影响滚动本身）。
window.addEventListener(
  "mousedown",
  (e) => {
    const el = e.target as HTMLElement;
    if (!(el instanceof HTMLElement)) return;
    const onVScroll = el.scrollHeight > el.clientHeight && e.offsetX >= el.clientWidth;
    const onHScroll = el.scrollWidth > el.clientWidth && e.offsetY >= el.clientHeight;
    if (onVScroll || onHScroll) e.stopPropagation();
  },
  true,
);

const isQuickPad =
  Boolean((window as { __QUICK_PAD__?: boolean }).__QUICK_PAD__) ||
  new URLSearchParams(window.location.search).get("window") === "quick-pad";
const isZhuaguiPad =
  Boolean((window as { __ZHUAGUI_PAD__?: boolean }).__ZHUAGUI_PAD__) ||
  new URLSearchParams(window.location.search).get("window") === "zhuagui-pad";
const isXiangyaoPad =
  Boolean((window as { __XIANGYAO_PAD__?: boolean }).__XIANGYAO_PAD__) ||
  new URLSearchParams(window.location.search).get("window") === "xiangyao-pad";
if (isZhuaguiPad || isXiangyaoPad) document.documentElement.classList.add("is-zg-glass");

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <MotionConfig reducedMotion="user">
      {isQuickPad ? (
        <CixinOverlay />
      ) : isZhuaguiPad ? (
        <ZhuaguiOverlay />
      ) : isXiangyaoPad ? (
        <XiangyaoOverlay />
      ) : (
        <StoreProvider>
          <UiProvider>
            <ZhuaguiProvider>
              <XiangyaoProvider>
                <App />
              </XiangyaoProvider>
            </ZhuaguiProvider>
          </UiProvider>
        </StoreProvider>
      )}
    </MotionConfig>
  </React.StrictMode>,
);
