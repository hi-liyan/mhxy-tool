import { match } from "pinyin-pro";

/**
 * 匹配物品名称：支持中文子串、英文/数字、拼音全拼及首字母（基于 pinyin-pro）
 * 例如："jll" / "jinliu" 匹配 "金柳露"，"80hz" 匹配 "80环装"，"cbt" 匹配 "藏宝图"
 */
export function matchPinyin(text: string, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  if (text.toLowerCase().includes(q)) return true;
  return match(text, q, { continuous: true }) !== null;
}
