use super::ledger::coin_display;
use serde_json::{json, Value};

const MIN_FEE_INDEX: i64 = 5;
const MAX_FEE_INDEX: i64 = 20;

fn round2(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

struct SkillMeta {
    label: &'static str,
    max_level: i64,
}

fn skill_meta(key: &str) -> Result<SkillMeta, String> {
    match key {
        "qiangshen" => Ok(SkillMeta { label: "强身术", max_level: 140 }),
        "mingxiang" => Ok(SkillMeta { label: "冥想", max_level: 160 }),
        "qiangzhuang" => Ok(SkillMeta { label: "强壮", max_level: 60 }),
        "shensu" => Ok(SkillMeta { label: "神速", max_level: 60 }),
        "pengren" => Ok(SkillMeta { label: "烹饪技巧", max_level: 140 }),
        "zhongyao" => Ok(SkillMeta { label: "中药医理", max_level: 140 }),
        "dazao" => Ok(SkillMeta { label: "打造技巧", max_level: 160 }),
        "caifeng" => Ok(SkillMeta { label: "裁缝技巧", max_level: 160 }),
        "lianjin" => Ok(SkillMeta { label: "炼金术", max_level: 160 }),
        "lingshi" => Ok(SkillMeta { label: "灵石技巧", max_level: 120 }),
        "anqi" => Ok(SkillMeta { label: "暗器技巧", max_level: 160 }),
        "qiaojiang" => Ok(SkillMeta { label: "巧匠之术", max_level: 160 }),
        "yangsheng" => Ok(SkillMeta { label: "养生之道", max_level: 160 }),
        "jianshen" => Ok(SkillMeta { label: "健身术", max_level: 160 }),
        other => Err(format!(
            "未知的帮派技能: {other}（可选：qiangshen/mingxiang/qiangzhuang/shensu/pengren/zhongyao/dazao/caifeng/lianjin/lingshi/anqi/qiaojiang/yangsheng/jianshen）"
        )),
    }
}

struct LevelMetrics {
    exp: i64,
    cost_coin: i64,
    banggong_cost: i64,
    banggong_required: i64,
    zicai: i64,
    player_level: i64,
}

fn single_level_metrics(key: &str, lv: i64, fee_index: i64) -> LevelMetrics {
    let l = lv as f64;
    let fee = fee_index as f64;

    if key == "qiangzhuang" || key == "shensu" {
        let exp = if lv <= 40 {
            (991.671624 * l * l * l).round() as i64
        } else {
            (871.735475 * l * l * l).round() as i64
        };
        let ratio = if lv <= 40 { 0.25 } else { 0.245714 };
        let cost_coin = (exp as f64 * ratio * (fee / 10.0)).round() as i64;
        let banggong_cost = if lv <= 40 { lv } else { lv * 2 };
        return LevelMetrics {
            exp,
            cost_coin,
            banggong_cost,
            banggong_required: lv * 5,
            zicai: 1,
            player_level: (lv * 3).max(60),
        };
    }

    if key == "lingshi" {
        let exp = if lv <= 40 {
            (0.35 * l * l * l + 10.0 * l * l + 200.0 * l).round() as i64
        } else {
            (1.66 * l * l * l).round() as i64
        };
        let cost_coin = (exp as f64 * 0.15 * (fee / 10.0)).round() as i64;
        return LevelMetrics {
            exp,
            cost_coin,
            banggong_cost: lv,
            banggong_required: lv * 5,
            zicai: 1,
            player_level: (lv - 20).max(0),
        };
    }

    let (exp, money_at_fee5, banggong_cost) = if lv <= 40 {
        let e = (0.35 * l * l * l + 10.0 * l * l + 200.0 * l).round() as i64;
        (e, (e as f64 * 3.0 / 16.0).round() as i64, lv)
    } else if lv <= 100 {
        let e = (0.573443 * l * l * l).round() as i64;
        (e, (e as f64 * 3.0 / 16.0).round() as i64, lv)
    } else if lv <= 120 {
        let e = (0.76405 * l * l * l).round() as i64;
        (e, (e as f64 * 3.0 / 16.0).round() as i64, lv)
    } else if key == "qiangshen" {
        let e = (1.53796 * l * l * l).round() as i64;
        (e, (e as f64 * 0.105109).round() as i64, lv)
    } else if lv <= 150 {
        let e = (1.15 * l * l * l).round() as i64;
        (e, (e as f64 * 3.0 / 16.0).round() as i64, lv)
    } else {
        let e = (2.3 * l * l * l).round() as i64;
        (e, (e as f64 * 3.0 / 16.0).round() as i64, lv * 2)
    };

    let cost_coin = (money_at_fee5 as f64 * (fee / 5.0)).round() as i64;

    LevelMetrics {
        exp,
        cost_coin,
        banggong_cost,
        banggong_required: lv * 5,
        zicai: 1,
        player_level: (lv - 20).max(0),
    }
}

pub fn calc_gang_skill(
    skill_key: &str,
    current_level: i64,
    target_level: i64,
    fee_index: i64,
    gold_price: f64,
) -> Result<Value, String> {
    let meta = skill_meta(skill_key)?;
    if !(0..meta.max_level).contains(&current_level) {
        return Err(format!("当前等级必须在 0 到 {} 之间", meta.max_level - 1));
    }
    if !(1..=meta.max_level).contains(&target_level) {
        return Err(format!("目标等级必须在 1 到 {} 之间", meta.max_level));
    }
    if target_level <= current_level {
        return Err("目标等级必须大于当前等级".into());
    }
    if !(MIN_FEE_INDEX..=MAX_FEE_INDEX).contains(&fee_index) {
        return Err(format!(
            "帮派学费指数必须在 {MIN_FEE_INDEX} 到 {MAX_FEE_INDEX} 之间"
        ));
    }

    let valid_gold = if gold_price.is_finite() && gold_price > 0.0 {
        Some(gold_price)
    } else {
        None
    };

    let mut levels = Vec::new();
    let mut total_exp = 0_i64;
    let mut total_cost_coin = 0_i64;
    let mut total_banggong_cost = 0_i64;
    let mut total_zicai = 0_i64;
    let mut last_banggong_required = target_level * 5;
    let mut last_player_level = 0_i64;

    for lv in (current_level + 1)..=target_level {
        let m = single_level_metrics(skill_key, lv, fee_index);
        let cost_rmb = valid_gold.map(|g| round2(m.cost_coin as f64 / g));
        levels.push(json!({
            "fromLevel": lv - 1,
            "toLevel": lv,
            "exp": m.exp,
            "costCoin": m.cost_coin,
            "costDisplay": coin_display(m.cost_coin as f64),
            "costRmb": cost_rmb,
            "banggongCost": m.banggong_cost,
            "banggongRequired": m.banggong_required,
            "zicai": m.zicai,
            "playerLevel": m.player_level,
        }));
        total_exp += m.exp;
        total_cost_coin += m.cost_coin;
        total_banggong_cost += m.banggong_cost;
        total_zicai += m.zicai;
        last_banggong_required = m.banggong_required;
        last_player_level = m.player_level;
    }

    let mut notes = vec![
        format!("当前按帮派学费指数 {fee_index}（范围 {MIN_FEE_INDEX}~{MAX_FEE_INDEX}，默认 10）计算金钱，游戏内升级优先扣除储备金。"),
        "学习帮派技能除扣除帮贡外，通常还要求当前帮贡 ≥ 目标等级 × 5，且需帮派已研究并有剩余资材。".to_string(),
    ];
    if skill_key == "qiangzhuang" || skill_key == "shensu" {
        notes.push(
            "强壮/神速要求人物等级 ≥ 60 且 ≥ 技能等级 × 3；50 级以上需完成飞升/化圣。".to_string(),
        );
    } else if target_level > 120 {
        notes.push("120 级以上（含强身 121~140、160 级技能 151~160）消耗按高阶公式递增，具体以游戏内帮派书院实时提示为准。".to_string());
    }

    Ok(json!({
        "skillKey": skill_key,
        "skillLabel": meta.label,
        "currentLevel": current_level,
        "targetLevel": target_level,
        "feeIndex": fee_index,
        "goldPriceUsed": valid_gold,
        "goldPriceDisplay": valid_gold.map(coin_display),
        "levels": levels,
        "total": {
            "exp": total_exp,
            "expDisplay": coin_display(total_exp as f64),
            "costCoin": total_cost_coin,
            "costDisplay": coin_display(total_cost_coin as f64),
            "costRmb": valid_gold.map(|g| round2(total_cost_coin as f64 / g)),
            "banggongCost": total_banggong_cost,
            "banggongRequired": last_banggong_required,
            "zicai": total_zicai,
            "playerLevel": last_player_level,
        },
        "notes": notes,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn qiangshen_0_to_140_matches_known_totals() {
        let res = calc_gang_skill("qiangshen", 0, 140, 5, 150_000.0).unwrap();
        assert_eq!(res["total"]["banggongCost"], 9_870);
        assert_eq!(res["total"]["banggongRequired"], 700);
        assert_eq!(res["levels"].as_array().unwrap().len(), 140);
        let exp = res["total"]["exp"].as_i64().unwrap();
        let coin = res["total"]["costCoin"].as_i64().unwrap();
        assert!((exp - 104_406_194).abs() < 50_000);
        assert!((coin - 13_901_235).abs() < 20_000);
        assert!(res["total"]["costRmb"].as_f64().unwrap() > 0.0);
    }

    #[test]
    fn qiangzhuang_0_to_40_matches_known_totals() {
        let res = calc_gang_skill("qiangzhuang", 0, 40, 10, 150_000.0).unwrap();
        assert_eq!(res["total"]["banggongCost"], 820);
        assert_eq!(res["total"]["playerLevel"], 120);
        let coin = res["total"]["costCoin"].as_i64().unwrap();
        assert!((coin - 166_700_000).abs() < 10_000);
    }
}
