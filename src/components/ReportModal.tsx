import { useEffect, useMemo, useState } from "react";
import type { Session } from "../types";
import { useStore } from "../store";
import { autoThreshold } from "../analysis";
import {
  DEFAULT_REPORT_OPTIONS,
  buildReport,
  renderReport,
  type ReportOptions,
} from "../report";
import { desktop, openReportDir, saveReportImage } from "../storage";
import { stampNow } from "../utils";
import { Modal, useUi } from "./ui";

const REPORT_OPTS_KEY = "mhxy-report-options";

const OPTION_ITEMS: { key: keyof ReportOptions; label: string }[] = [
  { key: "showServer", label: "区服名" },
  { key: "showYuan", label: "人民币折算" },
  { key: "showHourly", label: "时均收益" },
  { key: "showBasic", label: "基础数据" },
  { key: "showFinance", label: "收支明细" },
  { key: "showBreakdown", label: "收入构成条" },
  { key: "showAccounts", label: "参与角色" },
  { key: "showItems", label: "出货明细" },
  { key: "showGoldPrice", label: "金价快照" },
];

function loadReportOptions(): ReportOptions {
  try {
    const raw = localStorage.getItem(REPORT_OPTS_KEY);
    if (!raw) return { ...DEFAULT_REPORT_OPTIONS };
    const parsed = JSON.parse(raw) as Partial<ReportOptions>;
    return { ...DEFAULT_REPORT_OPTIONS, ...parsed };
  } catch {
    return { ...DEFAULT_REPORT_OPTIONS };
  }
}

/** 战报海报预览：复制到剪贴板或保存为图片 */
export function ReportModal({
  title,
  rangeText,
  sessions,
  single = false,
  onClose,
}: {
  title: string;
  rangeText: string;
  sessions: Session[];
  single?: boolean;
  onClose: () => void;
}) {
  const { db, items } = useStore();
  const { toast } = useUi();
  const [opts, setOpts] = useState<ReportOptions>(loadReportOptions);
  const [png, setPng] = useState<Blob | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const toggle = (key: keyof ReportOptions) => {
    setOpts((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      try {
        localStorage.setItem(REPORT_OPTS_KEY, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const threshold = useMemo(
    () => db.settings.windfallThreshold ?? autoThreshold(db.sessions.filter((s) => s.endAt !== null)),
    [db.settings.windfallThreshold, db.sessions],
  );

  const serverName = db.settings.cbgServer?.name ?? null;
  const goldPrice = db.settings.goldPrice;

  useEffect(() => {
    let alive = true;
    setError(null);
    const data = buildReport(
      { title, rangeText, sessions, accounts: db.accounts, single, serverName, goldPrice },
      items,
      threshold,
      opts,
    );
    renderReport(data)
      .then((b) => alive && setPng(b))
      .catch((e) => alive && setError(String(e)));
    return () => {
      alive = false;
    };
  }, [title, rangeText, sessions, db.accounts, single, serverName, goldPrice, items, threshold, opts]);

  const url = useMemo(() => (png ? URL.createObjectURL(png) : null), [png]);
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url]);

  const copy = async () => {
    if (!png) return;
    try {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
      toast("已复制，可以直接粘贴到聊天窗口");
    } catch {
      toast("复制失败，请改用「保存图片」", "err");
    }
  };

  const save = async () => {
    if (!png || busy) return;
    setBusy(true);
    try {
      const path = await saveReportImage(png, `report-${stampNow()}.png`);
      toast(path ? `已保存到 ${path}` : "已下载图片");
    } catch (e) {
      toast(String(e), "err");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="生成战报"
      onClose={onClose}
      width={620}
      footer={
        <>
          {desktop.available && (
            <button className="btn ghost" onClick={() => openReportDir().catch((e) => toast(String(e), "err"))}>
              打开图片文件夹
            </button>
          )}
          <button className="btn" onClick={save} disabled={!png || busy}>
            保存图片
          </button>
          <button className="btn primary" onClick={copy} disabled={!png}>
            复制图片
          </button>
        </>
      }
    >
      <div className="report-options">
        {OPTION_ITEMS.map((item) => (
          <label key={item.key}>
            <input
              type="checkbox"
              checked={opts[item.key]}
              onChange={() => toggle(item.key)}
            />
            {item.label}
          </label>
        ))}
      </div>
      <div className="report-preview" data-tauri-drag-region="false">
        {error ? <div className="loss">{error}</div> : url ? <img src={url} alt={title} /> : <div className="muted">正在生成…</div>}
      </div>
    </Modal>
  );
}
