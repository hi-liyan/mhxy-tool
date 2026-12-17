use super::ledger::coin_display;
use serde_json::{json, Value};

const MAX_XIULIAN_LEVEL: i64 = 25;
const EXP_PER_CLICK: i64 = 10;
const ZICAI_PER_CLICK: i64 = 5;
const BANGGONG_PER_LEVEL: i64 = 150;
const EXP_PER_FRUIT: i64 = 150;
const MAX_FRUITS_PER_DAY: i64 = 10;
const WAN: f64 = 10_000.0;

fn level_required_exp(level: i64) -> i64 {
    (level * level + level * 3 + 11) * 10
}

fn char_required_player_level(level: i64) -> i64 {
    level * 5 + 20
}

fn pet_required_player_level(level: i64) -> (i64, &'static str) {
    if level <= 9 {
        (65, "≥65级（69级上限9级）")
    } else if level <= 13 {
        (85, "≥85级（89级上限13级）")
    } else if level <= 17 {
        (105, "≥105级（109级上限17级）")
    } else if level <= 20 {
        (120, "≥120级（129级上限20级）")
    } else if level == 21 {
        (129, "≥129级（需飞升）")
    } else {
        (145, "≥145级（需飞升/化圣）")
    }
}

fn parse_level_range(current_level: i64, target_level: i64) -> Result<(i64, i64), String> {
    if !(0..MAX_XIULIAN_LEVEL).contains(&current_level) {
        return Err(format!(
            "当前修炼等级必须在 0 到 {} 之间",
            MAX_XIULIAN_LEVEL - 1
        ));
    }
    if !(1..=MAX_XIULIAN_LEVEL).contains(&target_level) {
        return Err(format!("目标修炼等级必须在 1 到 {MAX_XIULIAN_LEVEL} 之间"));
    }
    if target_level <= current_level {
        return Err("目标修炼等级必须大于当前修炼等级".into());
    }
    Ok((current_level, target_level))
}

fn round2(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

pub fn calc_character_xiulian(
    xiulian_type: &str,
    current_level: i64,
    target_level: i64,
    gold_price: f64,
) -> Result<Value, String> {
    let (cur, tgt) = parse_level_range(current_level, target_level)?;
    let (type_label, cost_per_click) = match xiulian_type {
        "attack" => ("攻击修炼", 30_000_i64),
        "spell" => ("法术修炼", 30_000_i64),
        "defense" => ("防御修炼", 20_000_i64),
        "anti_spell" => ("抗法修炼", 20_000_i64),
        "hunting" => ("猎术修炼", 30_000_i64),
        other => {
            return Err(format!(
                "未知的人物修炼类型: {other}（可选：attack/spell/defense/anti_spell/hunting）"
            ))
        }
    };
    let valid_gold = if gold_price.is_finite() && gold_price > 0.0 {
        Some(gold_price)
    } else {
        None
    };

    let mut levels = Vec::new();
    let mut total_exp = 0_i64;
    let mut total_clicks = 0_i64;
    let mut total_zicai = 0_i64;
    let mut total_cost_coin = 0_i64;

    for lv in (cur + 1)..=tgt {
        let exp = level_required_exp(lv);
        let clicks = exp / EXP_PER_CLICK;
        let zicai = clicks * ZICAI_PER_CLICK;
        let cost_coin = clicks * cost_per_click;
        let cost_rmb = valid_gold.map(|g| round2(cost_coin as f64 / g));
        let player_level = char_required_player_level(lv);
        let banggong_required = lv * BANGGONG_PER_LEVEL;

        levels.push(json!({
            "fromLevel": lv - 1,
            "toLevel": lv,
            "exp": exp,
            "clicks": clicks,
            "playerLevel": player_level,
            "banggongRequired": banggong_required,
            "zicai": zicai,
            "costCoin": cost_coin,
            "costDisplay": coin_display(cost_coin as f64),
            "costRmb": cost_rmb,
        }));

        total_exp += exp;
        total_clicks += clicks;
        total_zicai += zicai;
        total_cost_coin += cost_coin;
    }

    let mut notes = vec![
        format!(
            "帮派点修每次 +{} 经验、消耗 {} 资材；{}每次消耗 {} 万两。",
            EXP_PER_CLICK,
            ZICAI_PER_CLICK,
            type_label,
            cost_per_click / 10_000
        ),
        "帮贡为历史总帮贡门槛（目标等级 × 150），正常点修不扣除帮贡，且需入帮满 14 天。"
            .to_string(),
    ];
    if tgt > 20 {
        notes.push(
            "21～25 级修炼需角色完成飞升或化圣突破修炼上限，常规等级公式推算需 ≥145 级。"
                .to_string(),
        );
    }

    Ok(json!({
        "xiulianType": xiulian_type,
        "typeLabel": type_label,
        "costPerClick": cost_per_click,
        "costPerClickDisplay": coin_display(cost_per_click as f64),
        "currentLevel": cur,
        "targetLevel": tgt,
        "goldPriceUsed": valid_gold,
        "goldPriceDisplay": valid_gold.map(coin_display),
        "levels": levels,
        "total": {
            "exp": total_exp,
            "clicks": total_clicks,
            "playerLevel": char_required_player_level(tgt),
            "banggongRequired": tgt * BANGGONG_PER_LEVEL,
            "zicai": total_zicai,
            "costCoin": total_cost_coin,
            "costDisplay": coin_display(total_cost_coin as f64),
            "costRmb": valid_gold.map(|g| round2(total_cost_coin as f64 / g)),
        },
        "notes": notes,
    }))
}

pub fn calc_pet_xiulian(
    xiulian_type: &str,
    current_level: i64,
    target_level: i64,
    fruit_price_wan: Option<f64>,
    gold_price: f64,
) -> Result<Value, String> {
    let (cur, tgt) = parse_level_range(current_level, target_level)?;
    let type_label = match xiulian_type {
        "attack" => "攻击控制力",
        "defense" => "防御控制力",
        "spell" => "法术控制力",
        "anti_spell" => "抗法控制力",
        other => {
            return Err(format!(
                "未知的召唤兽修炼类型: {other}（可选：attack/defense/spell/anti_spell）"
            ))
        }
    };

    let fruit_price_coin: Option<i64> = match fruit_price_wan {
        Some(w) if w.is_finite() && w > 0.0 => Some((w * WAN).round() as i64),
        Some(_) => return Err("修炼果单价必须大于 0".into()),
        None => None,
    };
    let valid_gold = if gold_price.is_finite() && gold_price > 0.0 {
        Some(gold_price)
    } else {
        None
    };

    let mut levels = Vec::new();
    let mut total_exp = 0_i64;
    let mut total_fruits = 0_i64;
    let mut carry_exp = 0_i64;

    for lv in (cur + 1)..=tgt {
        let exp = level_required_exp(lv);
        let need = (exp - carry_exp).max(0);
        let fruits = (need + EXP_PER_FRUIT - 1) / EXP_PER_FRUIT;
        carry_exp = carry_exp + fruits * EXP_PER_FRUIT - exp;

        let (min_player_level, player_level_text) = pet_required_player_level(lv);
        let cost_coin = fruit_price_coin.map(|p| fruits * p);
        let cost_rmb = cost_coin.and_then(|c| valid_gold.map(|g| round2(c as f64 / g)));

        levels.push(json!({
            "fromLevel": lv - 1,
            "toLevel": lv,
            "exp": exp,
            "minPlayerLevel": min_player_level,
            "playerLevelText": player_level_text,
            "fruits": fruits,
            "carryOutExp": carry_exp,
            "costCoin": cost_coin,
            "costDisplay": cost_coin.map(|c| coin_display(c as f64)),
            "costRmb": cost_rmb,
        }));

        total_exp += exp;
        total_fruits += fruits;
    }

    let (target_min_level, target_level_text) = pet_required_player_level(tgt);
    let total_cost_coin = fruit_price_coin.map(|p| total_fruits * p);
    let total_cost_rmb = total_cost_coin.and_then(|c| valid_gold.map(|g| round2(c as f64 / g)));

    let notes = vec![
        format!(
            "每个修炼果增加 {} 点召唤兽修炼经验，人物 ≥65 级可用，每日最多使用 {} 个。",
            EXP_PER_FRUIT, MAX_FRUITS_PER_DAY
        ),
        "逐级果数按「余数顺延」计算：上一级溢出的经验自动结转至下一级，各等级果数之和严格等于总计果数。"
            .to_string(),
        "召唤兽修炼不消耗帮派资材与帮贡；若跑宝宝环，当人物等级 ≤ 修炼等级 × 5 + 20 时将不再获得该项经验。"
            .to_string(),
    ];

    Ok(json!({
        "xiulianType": xiulian_type,
        "typeLabel": type_label,
        "currentLevel": cur,
        "targetLevel": tgt,
        "fruitPriceCoin": fruit_price_coin,
        "fruitPriceDisplay": fruit_price_coin.map(|p| coin_display(p as f64)),
        "goldPriceUsed": valid_gold,
        "goldPriceDisplay": valid_gold.map(coin_display),
        "levels": levels,
        "total": {
            "exp": total_exp,
            "fruits": total_fruits,
            "carryOutExp": carry_exp,
            "minDays": (total_fruits + MAX_FRUITS_PER_DAY - 1) / MAX_FRUITS_PER_DAY,
            "minPlayerLevel": target_min_level,
            "playerLevelText": target_level_text,
            "costCoin": total_cost_coin,
            "costDisplay": total_cost_coin.map(|c| coin_display(c as f64)),
            "costRmb": total_cost_rmb,
        },
        "notes": notes,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn character_xiulian_0_to_20_matches_official_values() {
        let atk = calc_character_xiulian("attack", 0, 20, 150_000.0).unwrap();
        assert_eq!(atk["total"]["exp"], 37_200);
        assert_eq!(atk["total"]["clicks"], 3_720);
        assert_eq!(atk["total"]["zicai"], 18_600);
        assert_eq!(atk["total"]["costCoin"], 111_600_000);
        assert_eq!(atk["total"]["costRmb"], 744.0);
        assert_eq!(atk["total"]["playerLevel"], 120);
        assert_eq!(atk["total"]["banggongRequired"], 3_000);
        assert_eq!(atk["levels"].as_array().unwrap().len(), 20);
        assert_eq!(atk["levels"][0]["exp"], 150);
        assert_eq!(atk["levels"][19]["exp"], 4_710);

        let def = calc_character_xiulian("defense", 0, 20, 150_000.0).unwrap();
        assert_eq!(def["total"]["costCoin"], 74_400_000);
        assert_eq!(def["total"]["costRmb"], 496.0);
    }

    #[test]
    fn pet_xiulian_fruits_carry_over_sums_to_total() {
        let res = calc_pet_xiulian("attack", 0, 20, Some(75.0), 150_000.0).unwrap();
        assert_eq!(res["total"]["exp"], 37_200);
        assert_eq!(res["total"]["fruits"], 248);
        assert_eq!(res["total"]["costCoin"], 186_000_000);
        assert_eq!(res["total"]["costRmb"], 1240.0);

        let sum_fruits: i64 = res["levels"]
            .as_array()
            .unwrap()
            .iter()
            .map(|r| r["fruits"].as_i64().unwrap())
            .sum();
        assert_eq!(sum_fruits, 248);

        let partial = calc_pet_xiulian("spell", 10, 17, Some(80.0), 160_000.0).unwrap();
        let sum_partial: i64 = partial["levels"]
            .as_array()
            .unwrap()
            .iter()
            .map(|r| r["fruits"].as_i64().unwrap())
            .sum();
        assert_eq!(sum_partial, partial["total"]["fruits"].as_i64().unwrap());
    }
}
