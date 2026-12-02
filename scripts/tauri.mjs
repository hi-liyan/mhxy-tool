import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(import.meta.url);
const cli = require("@tauri-apps/cli");

const args = process.argv.slice(2);
const hasConfigFlag = args.some((a) => a === "-c" || a === "--config" || a.startsWith("--config="));

// 本地 dev 默认使用独立 identifier，避免与已安装的正式版争抢 WebView2 数据目录
if (args[0] === "dev" && !hasConfigFlag) {
  args.splice(1, 0, "-c", path.join("src-tauri", "tauri.dev.conf.json"));
}

cli.run(args, "pnpm tauri").catch((err) => {
  cli.logError(err.message);
  process.exit(1);
});
