use crate::models::{AccountBalance, ChecklistItem, PlannedRisk, TradeDetail, TradeJournal};
use serde::Serialize;
use std::collections::BTreeMap;

pub const PRIVACY_MODE_MASKED: &str = "r_multiple_only";
pub const PRIVACY_MODE_FULL: &str = "full";

pub fn privacy_mode_label(mask_usd: bool) -> &'static str {
    if mask_usd {
        PRIVACY_MODE_MASKED
    } else {
        PRIVACY_MODE_FULL
    }
}

fn has_non_empty_screenshot(journal: Option<&TradeJournal>) -> bool {
    journal
        .and_then(|j| j.screenshot_path.as_deref())
        .map(|p| !p.trim().is_empty())
        .unwrap_or(false)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpChecklistItem {
    pub label: String,
    pub checked: bool,
    pub sort_order: i64,
}

impl From<&ChecklistItem> for McpChecklistItem {
    fn from(c: &ChecklistItem) -> Self {
        Self {
            label: c.label.clone(),
            checked: c.checked,
            sort_order: c.sort_order,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpPlannedRisk {
    pub planned_stop: Option<f64>,
    pub planned_target: Option<f64>,
    pub risk_amount: Option<f64>,
    pub planned_rr: Option<f64>,
}

fn project_planned_risk(risk: Option<&PlannedRisk>, mask_usd: bool) -> Option<McpPlannedRisk> {
    risk.map(|r| McpPlannedRisk {
        planned_stop: r.planned_stop,
        planned_target: r.planned_target,
        risk_amount: if mask_usd { None } else { r.risk_amount },
        planned_rr: r.planned_rr,
    })
}

/// Proyeksi jurnal trade untuk MCP: mengganti `screenshot_path` lokal menjadi `has_screenshot`.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpTradeJournal {
    pub setup_tag: Option<String>,
    pub pre_trade_thesis: Option<String>,
    pub post_trade_review: Option<String>,
    pub emotion_tag: Option<String>,
    pub execution_grade: Option<String>,
    pub has_screenshot: bool,
    pub updated_at: i64,
}

fn project_journal(journal: Option<&TradeJournal>) -> Option<McpTradeJournal> {
    journal.map(|j| McpTradeJournal {
        setup_tag: j.setup_tag.clone(),
        pre_trade_thesis: j.pre_trade_thesis.clone(),
        post_trade_review: j.post_trade_review.clone(),
        emotion_tag: j.emotion_tag.clone(),
        execution_grade: j.execution_grade.clone(),
        has_screenshot: has_non_empty_screenshot(Some(j)),
        updated_at: j.updated_at,
    })
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpTradeSummary {
    pub id: i64,
    pub exchange: String,
    pub symbol: String,
    pub direction: String,
    pub entry_price: f64,
    pub exit_price: f64,
    pub entry_time: i64,
    pub exit_time: i64,
    pub size: Option<f64>,
    pub leverage: f64,
    pub margin_mode: Option<String>,
    pub realized_pnl: Option<f64>,
    pub pnl_source: String,
    pub r_multiple: Option<f64>,
    pub setup_tag: Option<String>,
    pub emotion_tag: Option<String>,
    pub execution_grade: Option<String>,
    pub has_screenshot: bool,
    pub tags: Vec<String>,
    pub privacy_mode: String,
}

pub fn project_trade_summary(detail: &TradeDetail, mask_usd: bool) -> McpTradeSummary {
    let t = &detail.trade;
    let j = detail.journal.as_ref();
    McpTradeSummary {
        id: t.id,
        exchange: t.exchange.clone(),
        symbol: t.symbol.clone(),
        direction: t.direction.clone(),
        entry_price: t.entry_price,
        exit_price: t.exit_price,
        entry_time: t.entry_time,
        exit_time: t.exit_time,
        size: if mask_usd { None } else { Some(t.size) },
        leverage: t.leverage,
        margin_mode: t.margin_mode.clone(),
        realized_pnl: if mask_usd { None } else { Some(t.realized_pnl) },
        pnl_source: t.pnl_source.clone(),
        r_multiple: detail.r_multiple,
        setup_tag: j.and_then(|x| x.setup_tag.clone()),
        emotion_tag: j.and_then(|x| x.emotion_tag.clone()),
        execution_grade: j.and_then(|x| x.execution_grade.clone()),
        has_screenshot: has_non_empty_screenshot(j),
        tags: detail.tags.iter().map(|tag| tag.name.clone()).collect(),
        privacy_mode: privacy_mode_label(mask_usd).to_string(),
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpTradeDetail {
    pub id: i64,
    pub exchange: String,
    pub external_id: Option<String>,
    pub symbol: String,
    pub direction: String,
    pub entry_price: f64,
    pub exit_price: f64,
    pub entry_time: i64,
    pub exit_time: i64,
    pub size: Option<f64>,
    pub leverage: f64,
    pub margin_mode: Option<String>,
    pub realized_pnl: Option<f64>,
    pub pnl_source: String,
    pub fee_open: Option<f64>,
    pub fee_close: Option<f64>,
    pub fee_open_maker: Option<f64>,
    pub fee_close_maker: Option<f64>,
    pub funding_fee: Option<f64>,
    pub created_at: i64,
    pub updated_at: i64,
    pub r_multiple: Option<f64>,
    pub journal: Option<McpTradeJournal>,
    pub planned_risk: Option<McpPlannedRisk>,
    pub checklist: Vec<McpChecklistItem>,
    pub tags: Vec<String>,
    pub privacy_mode: String,
}

pub fn project_trade_detail(detail: &TradeDetail, mask_usd: bool) -> McpTradeDetail {
    let t = &detail.trade;
    McpTradeDetail {
        id: t.id,
        exchange: t.exchange.clone(),
        external_id: t.external_id.clone(),
        symbol: t.symbol.clone(),
        direction: t.direction.clone(),
        entry_price: t.entry_price,
        exit_price: t.exit_price,
        entry_time: t.entry_time,
        exit_time: t.exit_time,
        size: if mask_usd { None } else { Some(t.size) },
        leverage: t.leverage,
        margin_mode: t.margin_mode.clone(),
        realized_pnl: if mask_usd { None } else { Some(t.realized_pnl) },
        pnl_source: t.pnl_source.clone(),
        fee_open: if mask_usd { None } else { Some(t.fee_open) },
        fee_close: if mask_usd { None } else { Some(t.fee_close) },
        fee_open_maker: if mask_usd { None } else { t.fee_open_maker },
        fee_close_maker: if mask_usd { None } else { t.fee_close_maker },
        funding_fee: if mask_usd { None } else { Some(t.funding_fee) },
        created_at: t.created_at,
        updated_at: t.updated_at,
        r_multiple: detail.r_multiple,
        journal: project_journal(detail.journal.as_ref()),
        planned_risk: project_planned_risk(detail.planned_risk.as_ref(), mask_usd),
        checklist: detail.checklist.iter().map(McpChecklistItem::from).collect(),
        tags: detail.tags.iter().map(|tag| tag.name.clone()).collect(),
        privacy_mode: privacy_mode_label(mask_usd).to_string(),
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpBalance {
    pub exchange: String,
    pub asset: String,
    pub total: Option<f64>,
    pub available: Option<f64>,
    pub unrealized_pnl: Option<f64>,
    pub updated_at: i64,
    pub privacy_mode: String,
}

pub fn project_balance(balance: &AccountBalance, mask_usd: bool) -> McpBalance {
    McpBalance {
        exchange: balance.exchange.clone(),
        asset: balance.asset.clone(),
        total: if mask_usd { None } else { Some(balance.total) },
        available: if mask_usd {
            None
        } else {
            Some(balance.available)
        },
        unrealized_pnl: if mask_usd {
            None
        } else {
            Some(balance.unrealized_pnl)
        },
        updated_at: balance.updated_at,
        privacy_mode: privacy_mode_label(mask_usd).to_string(),
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpGroupStat {
    pub key: String,
    pub trades: usize,
    pub wins: usize,
    pub losses: usize,
    pub breakeven: usize,
    pub win_rate: f64,
    pub total_r: Option<f64>,
    pub avg_r: Option<f64>,
    pub net_pnl: Option<f64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpPerformanceSummary {
    pub total_trades: usize,
    pub wins: usize,
    pub losses: usize,
    pub breakeven: usize,
    pub win_rate: f64,
    pub total_r: Option<f64>,
    pub avg_r: Option<f64>,
    pub expectancy_r: Option<f64>,
    pub trades_with_r: usize,
    pub net_pnl: Option<f64>,
    pub profit_factor: Option<f64>,
    pub by_setup: Vec<McpGroupStat>,
    pub by_emotion: Vec<McpGroupStat>,
    pub by_grade: Vec<McpGroupStat>,
    pub privacy_mode: String,
}

#[derive(Default)]
struct GroupAccumulator {
    trades: usize,
    wins: usize,
    losses: usize,
    breakeven: usize,
    sum_r: f64,
    count_r: usize,
    net_pnl: f64,
}

impl GroupAccumulator {
    fn add(&mut self, realized_pnl: f64, r_multiple: Option<f64>) {
        self.trades += 1;
        if realized_pnl > 1e-9 {
            self.wins += 1;
        } else if realized_pnl < -1e-9 {
            self.losses += 1;
        } else {
            self.breakeven += 1;
        }
        if let Some(r) = r_multiple {
            if r.is_finite() {
                self.sum_r += r;
                self.count_r += 1;
            }
        }
        self.net_pnl += realized_pnl;
    }

    fn finish(self, key: String, mask_usd: bool) -> McpGroupStat {
        let win_rate = if self.trades > 0 {
            (self.wins as f64 / self.trades as f64) * 100.0
        } else {
            0.0
        };
        let (total_r, avg_r) = if self.count_r > 0 {
            (Some(self.sum_r), Some(self.sum_r / self.count_r as f64))
        } else {
            (None, None)
        };
        McpGroupStat {
            key,
            trades: self.trades,
            wins: self.wins,
            losses: self.losses,
            breakeven: self.breakeven,
            win_rate,
            total_r,
            avg_r,
            net_pnl: if mask_usd { None } else { Some(self.net_pnl) },
        }
    }
}

pub fn compute_performance_summary(
    trades: &[TradeDetail],
    mask_usd: bool,
) -> McpPerformanceSummary {
    let mut wins = 0usize;
    let mut losses = 0usize;
    let mut breakeven = 0usize;
    let mut gross_win = 0.0f64;
    let mut gross_loss = 0.0f64;
    let mut net_pnl = 0.0f64;
    let mut total_r_sum = 0.0f64;
    let mut r_count = 0usize;
    let mut win_r_sum = 0.0f64;
    let mut r_wins = 0usize;
    let mut loss_r_sum = 0.0f64;
    let mut r_losses = 0usize;

    let mut by_setup: BTreeMap<String, GroupAccumulator> = BTreeMap::new();
    let mut by_emotion: BTreeMap<String, GroupAccumulator> = BTreeMap::new();
    let mut by_grade: BTreeMap<String, GroupAccumulator> = BTreeMap::new();

    for detail in trades {
        let pnl = detail.trade.realized_pnl;
        net_pnl += pnl;
        if pnl > 1e-9 {
            wins += 1;
            gross_win += pnl;
        } else if pnl < -1e-9 {
            losses += 1;
            gross_loss += pnl.abs();
        } else {
            breakeven += 1;
        }

        let valid_r = detail.r_multiple.filter(|r| r.is_finite());
        if let Some(r) = valid_r {
            total_r_sum += r;
            r_count += 1;
            if pnl > 1e-9 {
                win_r_sum += r;
                r_wins += 1;
            } else if pnl < -1e-9 {
                loss_r_sum += r.abs();
                r_losses += 1;
            }
        }

        let setup_key = detail
            .journal
            .as_ref()
            .and_then(|j| j.setup_tag.as_deref())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("(untagged)")
            .to_string();
        by_setup.entry(setup_key).or_default().add(pnl, valid_r);

        let emotion_key = detail
            .journal
            .as_ref()
            .and_then(|j| j.emotion_tag.as_deref())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("(untagged)")
            .to_string();
        by_emotion.entry(emotion_key).or_default().add(pnl, valid_r);

        let grade_key = detail
            .journal
            .as_ref()
            .and_then(|j| j.execution_grade.as_deref())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("(ungraded)")
            .to_string();
        by_grade.entry(grade_key).or_default().add(pnl, valid_r);
    }

    let total_trades = trades.len();
    let win_rate = if total_trades > 0 {
        (wins as f64 / total_trades as f64) * 100.0
    } else {
        0.0
    };
    let (total_r, avg_r) = if r_count > 0 {
        (Some(total_r_sum), Some(total_r_sum / r_count as f64))
    } else {
        (None, None)
    };
    let expectancy_r = if r_count > 0 {
        // Gunakan r_count sebagai penyebut agar konsisten dengan avg_win_r dan avg_loss_r.
        let p_win = r_wins as f64 / r_count as f64;
        let p_loss = r_losses as f64 / r_count as f64;
        let avg_win_r = if r_wins > 0 {
            win_r_sum / r_wins as f64
        } else {
            0.0
        };
        let avg_loss_r = if r_losses > 0 {
            loss_r_sum / r_losses as f64
        } else {
            0.0
        };
        Some(p_win * avg_win_r - p_loss * avg_loss_r)
    } else {
        None
    };

    let profit_factor = if mask_usd || gross_loss <= 1e-9 {
        None
    } else {
        Some(gross_win / gross_loss)
    };

    McpPerformanceSummary {
        total_trades,
        wins,
        losses,
        breakeven,
        win_rate,
        total_r,
        avg_r,
        expectancy_r,
        trades_with_r: r_count,
        net_pnl: if mask_usd { None } else { Some(net_pnl) },
        profit_factor,
        by_setup: by_setup
            .into_iter()
            .map(|(k, v)| v.finish(k, mask_usd))
            .collect(),
        by_emotion: by_emotion
            .into_iter()
            .map(|(k, v)| v.finish(k, mask_usd))
            .collect(),
        by_grade: by_grade
            .into_iter()
            .map(|(k, v)| v.finish(k, mask_usd))
            .collect(),
        privacy_mode: privacy_mode_label(mask_usd).to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{Trade, TradeTag};

    fn sample_detail() -> TradeDetail {
        TradeDetail {
            trade: Trade {
                id: 7,
                exchange: "binance".to_string(),
                external_id: Some("ext-7".to_string()),
                symbol: "BTCUSDT".to_string(),
                direction: "long".to_string(),
                entry_price: 60000.0,
                exit_price: 63000.0,
                entry_time: 1000,
                exit_time: 2000,
                size: 0.5,
                leverage: 10.0,
                margin_mode: Some("isolated".to_string()),
                realized_pnl: 1500.0,
                pnl_source: "exchange_reported".to_string(),
                fee_open: 12.0,
                fee_close: 13.0,
                fee_open_maker: Some(2.0),
                fee_close_maker: Some(3.0),
                funding_fee: -1.5,
                created_at: 1000,
                updated_at: 2000,
            },
            journal: Some(TradeJournal {
                trade_id: 7,
                setup_tag: Some("Breakout".to_string()),
                pre_trade_thesis: Some("HTF bullish".to_string()),
                post_trade_review: Some("Sesuai rencana".to_string()),
                emotion_tag: Some("Tenang".to_string()),
                execution_grade: Some("A".to_string()),
                screenshot_path: Some("/home/user/.local/share/nitirekso/screenshots/secret.png".to_string()),
                updated_at: 2000,
            }),
            planned_risk: Some(PlannedRisk {
                trade_id: 7,
                planned_stop: Some(59000.0),
                planned_target: Some(64000.0),
                risk_amount: Some(500.0),
                planned_rr: Some(4.0),
            }),
            checklist: vec![],
            tags: vec![TradeTag {
                id: 1,
                name: "London".to_string(),
            }],
            r_multiple: Some(3.0),
        }
    }

    #[test]
    fn test_mask_usd_redacts_money_and_never_leaks_screenshot_path() {
        let d = sample_detail();
        let masked = serde_json::to_value(project_trade_detail(&d, true)).unwrap();
        assert_eq!(masked["privacyMode"], "r_multiple_only");
        assert!(masked["size"].is_null());
        assert!(masked["realizedPnl"].is_null());
        assert!(masked["feeOpen"].is_null());
        assert!(masked["feeClose"].is_null());
        assert!(masked["feeOpenMaker"].is_null());
        assert!(masked["feeCloseMaker"].is_null());
        assert!(masked["fundingFee"].is_null());
        assert!(masked["plannedRisk"]["riskAmount"].is_null());
        assert_eq!(masked["entryPrice"], 60000.0);
        assert_eq!(masked["exitPrice"], 63000.0);
        assert_eq!(masked["leverage"], 10.0);
        assert_eq!(masked["rMultiple"], 3.0);
        assert_eq!(masked["plannedRisk"]["plannedStop"], 59000.0);
        assert_eq!(masked["plannedRisk"]["plannedTarget"], 64000.0);
        assert_eq!(masked["plannedRisk"]["plannedRr"], 4.0);
        assert_eq!(masked["journal"]["hasScreenshot"], true);
        assert!(masked["journal"].get("screenshotPath").is_none());
        assert!(!masked.to_string().contains("secret.png"));

        let unmasked = serde_json::to_value(project_trade_detail(&d, false)).unwrap();
        assert_eq!(unmasked["privacyMode"], "full");
        assert_eq!(unmasked["realizedPnl"], 1500.0);
        assert_eq!(unmasked["size"], 0.5);
        assert_eq!(unmasked["plannedRisk"]["riskAmount"], 500.0);
        assert_eq!(unmasked["journal"]["hasScreenshot"], true);
        assert!(unmasked["journal"].get("screenshotPath").is_none());
        assert!(!unmasked.to_string().contains("secret.png"));
    }

    #[test]
    fn test_balance_projection_masks_all_numeric_amounts() {
        let bal = AccountBalance {
            exchange: "binance".to_string(),
            asset: "USDT".to_string(),
            total: 12345.67,
            available: 10000.0,
            unrealized_pnl: -45.5,
            updated_at: 9999,
        };
        let masked = serde_json::to_value(project_balance(&bal, true)).unwrap();
        assert_eq!(masked["exchange"], "binance");
        assert_eq!(masked["asset"], "USDT");
        assert!(masked["total"].is_null());
        assert!(masked["available"].is_null());
        assert!(masked["unrealizedPnl"].is_null());
        assert_eq!(masked["privacyMode"], "r_multiple_only");

        let full = serde_json::to_value(project_balance(&bal, false)).unwrap();
        assert_eq!(full["total"], 12345.67);
        assert_eq!(full["privacyMode"], "full");
    }

    #[test]
    fn test_expectancy_r_uses_r_count_denominator_for_mixed_trades() {
        let make_trade = |id: i64, pnl: f64, r_multiple: Option<f64>| {
            let mut d = sample_detail();
            d.trade.id = id;
            d.trade.realized_pnl = pnl;
            d.r_multiple = r_multiple;
            d
        };

        // 5 trade total (3 win, 2 loss), tetapi hanya 2 trade memiliki r_multiple (1 win +3R, 1 loss -1R).
        let trades = vec![
            make_trade(1, 300.0, Some(3.0)),
            make_trade(2, -100.0, Some(-1.0)),
            make_trade(3, 150.0, None),
            make_trade(4, 200.0, None),
            make_trade(5, -50.0, None),
        ];

        let summary = compute_performance_summary(&trades, true);
        assert_eq!(summary.total_trades, 5);
        assert_eq!(summary.wins, 3);
        assert_eq!(summary.losses, 2);
        assert_eq!(summary.breakeven, 0);
        assert!((summary.win_rate - 60.0).abs() < 1e-9);
        assert_eq!(summary.trades_with_r, 2);
        assert_eq!(summary.total_r, Some(2.0));
        assert_eq!(summary.avg_r, Some(1.0));
        // Ekspektasi berbasis r_count=2: (1/2 * 3.0) - (1/2 * 1.0) = 1.0
        assert!((summary.expectancy_r.unwrap() - 1.0).abs() < 1e-9);
    }
}
