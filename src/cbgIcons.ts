import rawCatalog from "./cbgCatalog.json";
import type { CharacterProfile } from "./types";

interface CbgCatalogRow {
  id: string;
  category: string;
  subCategory: string;
  name: string;
  iconPath: string;
}

const CATALOG = rawCatalog as CbgCatalogRow[];

const ROLE_SMALL_MODULES = import.meta.glob("./assets/cbg/roles/*.{gif,png,jpg,webp}", {
  eager: true,
  import: "default",
}) as Record<string, string>;

const ROLE_BIG_MODULES = import.meta.glob("./assets/cbg/roles_big/*.{gif,png,jpg,webp}", {
  eager: true,
  import: "default",
}) as Record<string, string>;

const ROLE_SKILL_MODULES = import.meta.glob("./assets/cbg/role_skills/*.{gif,png,jpg,webp}", {
  eager: true,
  import: "default",
}) as Record<string, string>;

export const ROLE_OPTIONS: { id: string; name: string }[] = CATALOG.filter((e) => e.category === "role")
  .sort((a, b) => Number(a.id) - Number(b.id))
  .map((e) => ({ id: e.id, name: e.name }));

const ROLE_SMALL_BY_NAME = new Map<string, string>();
const ROLE_BIG_BY_NAME = new Map<string, string>();
const SKILL_BY_NAME = new Map<string, string>();

for (const row of CATALOG) {
  if (row.category === "role") {
    const url = ROLE_SMALL_MODULES[row.iconPath];
    if (url) ROLE_SMALL_BY_NAME.set(row.name, url);
  } else if (row.category === "role_big") {
    const url = ROLE_BIG_MODULES[row.iconPath];
    if (url) ROLE_BIG_BY_NAME.set(row.name, url);
  } else if (row.category === "role_skill") {
    const url = ROLE_SKILL_MODULES[row.iconPath];
    if (url && !SKILL_BY_NAME.has(row.name)) {
      SKILL_BY_NAME.set(row.name, url);
    }
  }
}

/** 门派默认代表角色（未显式指定角色造型时按门派兜底） */
const SECT_DEFAULT_ROLE: Record<string, string> = {
  无底洞: "骨精灵",
  女儿村: "飞燕女",
  阴曹地府: "骨精灵",
  普陀山: "舞天姬",
  化生寺: "逍遥生",
  龙宫: "龙太子",
  神木林: "巫蛮儿",
  魔王寨: "巨魔王",
  大唐官府: "剑侠客",
  狮驼岭: "虎头怪",
  凌波城: "神天兵",
  方寸山: "逍遥生",
  五庄观: "龙太子",
  天宫: "神天兵",
  盘丝洞: "狐美人",
  花果山: "孙小圣",
  女魃墓: "影精灵",
  天机城: "偃无师",
  东海渊: "桃夭夭",
  九黎城: "影精灵",
};

/** 判断账号是否实际维护了角色档案（未维护时不显示头像） */
export function hasMaintainedProfile(profile?: CharacterProfile): boolean {
  if (!profile) return false;
  const b = profile.basic;
  return Boolean(
    b.role?.trim() ||
      b.sect.trim() ||
      b.nickname?.trim() ||
      b.level > 0,
  );
}

/** 解析角色造型名称（优先显式指定的 role，其次按门派推断默认造型） */
export function resolveRoleName(profile?: CharacterProfile): string | null {
  if (!hasMaintainedProfile(profile) || !profile) return null;
  const explicit = profile.basic.role?.trim();
  if (explicit && ROLE_SMALL_BY_NAME.has(explicit)) return explicit;
  const sect = profile.basic.sect.trim();
  if (sect && SECT_DEFAULT_ROLE[sect]) return SECT_DEFAULT_ROLE[sect];
  return null;
}

/** 获取角色小头像（开刷页、总览列表等使用） */
export function resolveRoleAvatar(profile?: CharacterProfile, size: "small" | "big" = "small"): string | null {
  const roleName = resolveRoleName(profile);
  if (!roleName) return null;
  return size === "big"
    ? ROLE_BIG_BY_NAME.get(roleName) ?? ROLE_SMALL_BY_NAME.get(roleName) ?? null
    : ROLE_SMALL_BY_NAME.get(roleName) ?? null;
}

/** 获取人物技能图标（师门技能、帮派辅助/生活技能、剧情技能） */
export function resolveRoleSkillIcon(skillName: string): string | null {
  const name = skillName.trim();
  if (!name) return null;
  const exact = SKILL_BY_NAME.get(name);
  if (exact) return exact;
  // 模糊匹配（如简称或带括号）
  for (const [key, url] of SKILL_BY_NAME.entries()) {
    if (name.includes(key) || key.includes(name)) return url;
  }
  return null;
}
