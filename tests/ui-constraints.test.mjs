import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const SRC_DIR = path.join(ROOT, "src");

function walk(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walk(full));
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

const violations = [];
const datalistRe = /<datalist\b/i;
const inputListRe = /<input\b[^>]*\blist\s*=/i;
const segTagRe = /<SegmentedControl\b([\s\S]*?)>/g;

for (const file of walk(SRC_DIR)) {
  const text = fs.readFileSync(file, "utf8");
  const rel = path.relative(ROOT, file).replace(/\\/g, "/");
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (datalistRe.test(line) || inputListRe.test(line)) {
      violations.push(`${rel}:${i + 1}: 禁止使用原生 <datalist> 或 <input list="...">，请改用 src/components/ui.tsx 中的 ComboInput`);
    }
  }
  for (const m of text.matchAll(segTagRe)) {
    if (!/\blayoutId\s*=/.test(m[1])) {
      const lineNo = text.slice(0, m.index).split(/\r?\n/).length;
      violations.push(`${rel}:${lineNo}: <SegmentedControl> 必须传入唯一的 layoutId 以启用滑块弹簧动画`);
    }
  }
}

if (violations.length > 0) {
  console.error("前端控件约束检查失败：\n" + violations.join("\n"));
  process.exit(1);
}

console.log("ui-constraints.test.mjs: 前端控件约束检查通过（无 <datalist>，且所有 SegmentedControl 均已配置 layoutId）");
