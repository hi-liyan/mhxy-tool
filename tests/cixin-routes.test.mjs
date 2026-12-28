import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith(".") && !specifier.endsWith(".ts") && !specifier.endsWith(".mjs")) {
      return nextResolve(`${specifier}.ts`, context);
    }
    return nextResolve(specifier, context);
  },
});

const { resolveBestRoute } = await import("../src/components/cixinRoutes.ts");
const { createInitialBoard, recommendMoves, DEFAULT_CIXIN_PREFS } = await import(
  "../src/components/cixinEngine.ts"
);

const labelToIdx = (label) => (Number(label.slice(1)) - 1) * 8 + (label.charCodeAt(0) - 65);

test("jy cells split between flying talisman and Aolai -> Donghaiwan east gate", () => {
  const b8 = resolveBestRoute(labelToIdx("B8"), DEFAULT_CIXIN_PREFS, null);
  assert.ok(b8);
  assert.equal(b8.kind, "fly");
  assert.equal(b8.shortLabel, "建邺飞行符");

  const g8 = resolveBestRoute(labelToIdx("G8"), DEFAULT_CIXIN_PREFS, null);
  const h8 = resolveBestRoute(labelToIdx("H8"), DEFAULT_CIXIN_PREFS, null);
  assert.ok(g8 && h8);
  assert.equal(g8.shortLabel, "傲来→东海→建邺东");
  assert.equal(h8.shortLabel, "傲来→东海→建邺东");
  assert.equal(g8.entryX, 274);
  assert.equal(g8.entryY, 54);
});

test("jnyw cells split between Chang'an east gate and Jianye east entry", () => {
  const b7 = resolveBestRoute(labelToIdx("B7"), DEFAULT_CIXIN_PREFS, null);
  const f7 = resolveBestRoute(labelToIdx("F7"), DEFAULT_CIXIN_PREFS, null);
  assert.equal(b7?.shortLabel, "长安东门");
  assert.equal(f7?.shortLabel, "建邺→野外东");
});

test("gj, jw, dhw select expected fastest portal entry", () => {
  const c6 = resolveBestRoute(labelToIdx("C6"), DEFAULT_CIXIN_PREFS, null);
  const a8 = resolveBestRoute(labelToIdx("A8"), DEFAULT_CIXIN_PREFS, null);
  const f4 = resolveBestRoute(labelToIdx("F4"), DEFAULT_CIXIN_PREFS, null);
  assert.equal(c6?.shortLabel, "长安驿站");
  assert.equal(a8?.shortLabel, "朱紫→境外西");
  assert.equal(f4?.shortLabel, "建邺→东海西");
});

test("same-map close move prefers walking directly over re-teleporting", () => {
  const h6 = resolveBestRoute(labelToIdx("H6"), DEFAULT_CIXIN_PREFS, {
    mapId: "hgs",
    x: 13,
    y: 44,
  });
  assert.ok(h6);
  assert.equal(h6.kind, "same_map");
  assert.ok(h6.shortLabel.startsWith("同图直跑"));
});

test("hasWestFlags toggles xl and bx routes to direct flag", () => {
  const noFlag = resolveBestRoute(labelToIdx("A4"), { hasWestFlags: false }, null);
  const withFlag = resolveBestRoute(labelToIdx("A4"), { hasWestFlags: true }, null);
  assert.equal(noFlag?.kind, "portal");
  assert.equal(withFlag?.kind, "flag");
});

test("recommendMoves attaches route info to every recommendation", () => {
  const res = recommendMoves(createInitialBoard(), "speed", DEFAULT_CIXIN_PREFS);
  assert.ok(res.recommendations.length > 0);
  for (const r of res.recommendations) {
    assert.ok(r.route, `missing route for ${r.label}`);
    assert.ok(r.route.label.length > 0);
    assert.ok(r.route.shortLabel.length > 0);
  }
});
