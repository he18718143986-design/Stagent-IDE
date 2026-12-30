import { DEMO_ENTRY, type DemoAsset, type GeneratedDemo } from "./types";

/**
 * 工作室经营管理系统（Studio Manager）静态交互原型生成器。
 *
 * 严格遵守 Stagent Demo 安全约束：
 * - 纯静态 HTML / CSS / JS，无外网请求、无 CDN、无字体外链（兼容 CSP connect-src 'none'）；
 * - 零 window.alert / confirm / prompt，全部使用页面内模态框与校验提示；
 * - 所有用户文本经 escapeHtml 转义后渲染；
 * - 对 localStorage 做 try/catch 降级，在 sandbox="allow-scripts"（无 allow-same-origin）
 *   iframe 内平稳运行于内存模式，在独立 Origin 打开时自动持久化。
 */

const STUDIO_INTENT_RE =
  /工作室|个体|接单|做东西|定制|定金|尾款|没付款|未付款|微信.{0,8}excel|excel.{0,8}微信|赚了多少钱/i;

export function isStudioManagerIntent(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  if (/studio\s*manager/i.test(t)) return true;
  if (STUDIO_INTENT_RE.test(t)) return true;
  return /客户|顾客/.test(t) && /订单|定金|付款|收款|尾款/.test(t);
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderHtml(title: string): string {
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)}</title>
  <link rel="stylesheet" href="styles.css" />
</head>
<body>
  <div class="app-shell">
    <aside class="sidebar" aria-label="主导航">
      <div class="brand">
        <div class="brand-mark" aria-hidden="true">S</div>
        <div>
          <div class="brand-name">Studio Manager</div>
          <div class="brand-sub">${escapeHtml(title)}</div>
        </div>
      </div>
      <nav class="nav" role="navigation" aria-label="功能菜单">
        <button type="button" class="nav-btn is-active" data-view="dashboard">工作台</button>
        <button type="button" class="nav-btn" data-view="customers">客户管理</button>
        <button type="button" class="nav-btn" data-view="orders">订单管理</button>
        <button type="button" class="nav-btn" data-view="payments">收款记录</button>
        <button type="button" class="nav-btn" data-view="stats">经营统计</button>
      </nav>
      <div class="sidebar-foot">
        <button type="button" class="btn btn-subtle btn-block" id="btn-seed">导入示例数据</button>
        <button type="button" class="btn btn-subtle btn-block" id="btn-export">导出备份</button>
        <button type="button" class="btn btn-ghost-danger btn-block" id="btn-clear-all">清空数据</button>
      </div>
    </aside>

    <div class="main-wrap">
      <header class="topbar">
        <div>
          <h1 id="page-title">工作台</h1>
          <p id="page-subtitle" class="subtitle">打开就知道今天要收哪些款、处理哪些单</p>
        </div>
        <div class="topbar-actions" id="topbar-actions"></div>
      </header>

      <div id="storage-notice" class="notice" hidden></div>

      <main id="content" class="content" tabindex="-1"></main>
    </div>
  </div>

  <nav class="mobile-nav" aria-label="移动端菜单">
    <button type="button" class="m-nav-btn is-active" data-view="dashboard">工作台</button>
    <button type="button" class="m-nav-btn" data-view="customers">客户</button>
    <button type="button" class="m-nav-btn" data-view="orders">订单</button>
    <button type="button" class="m-nav-btn" data-view="payments">收款</button>
    <button type="button" class="m-nav-btn" data-view="stats">统计</button>
  </nav>

  <div id="modal-root" class="modal-backdrop" hidden>
    <div class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">
      <div class="modal-head">
        <h2 id="modal-title"></h2>
        <button type="button" class="icon-btn" id="modal-close" aria-label="关闭弹窗">×</button>
      </div>
      <div id="modal-body" class="modal-body"></div>
    </div>
  </div>

  <div id="toast" class="toast" role="status" aria-live="polite" hidden></div>
  <script src="app.js"></script>
</body>
</html>
`;
}

function renderCss(): string {
  return `:root {
  --bg: #f6f7f9;
  --surface: #ffffff;
  --border: #e4e7ec;
  --border-strong: #cbd2d9;
  --text: #101828;
  --text-muted: #475467;
  --text-soft: #667085;
  --primary: #0f766e;
  --primary-hover: #115e59;
  --primary-soft: #f0fdfa;
  --warn: #b45309;
  --warn-soft: #fffbeb;
  --danger: #be123c;
  --danger-soft: #fff1f2;
  --ok: #047857;
  --ok-soft: #ecfdf5;
  --radius: 10px;
  --shadow: 0 1px 2px rgba(16, 24, 40, 0.05);
}
* { box-sizing: border-box; }
html, body {
  margin: 0;
  padding: 0;
  background: var(--bg);
  color: var(--text);
  font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", "Segoe UI", sans-serif;
  font-size: 14px;
  line-height: 1.5;
  overflow-x: hidden;
}
.num { font-variant-numeric: tabular-nums; }
.app-shell {
  display: grid;
  grid-template-columns: 224px minmax(0, 1fr);
  min-height: 100vh;
}
.sidebar {
  background: var(--surface);
  border-right: 1px solid var(--border);
  padding: 20px 14px;
  display: flex;
  flex-direction: column;
  gap: 20px;
  position: sticky;
  top: 0;
  height: 100vh;
}
.brand { display: flex; align-items: center; gap: 10px; padding: 0 6px; }
.brand-mark {
  width: 34px; height: 34px; border-radius: 8px;
  background: var(--primary); color: #fff;
  display: grid; place-items: center; font-weight: 700; font-size: 16px;
}
.brand-name { font-weight: 700; font-size: 15px; letter-spacing: -0.01em; }
.brand-sub { font-size: 12px; color: var(--text-soft); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 145px; }
.nav { display: flex; flex-direction: column; gap: 4px; flex: 1; }
.nav-btn {
  text-align: left; border: 0; background: transparent; color: var(--text-muted);
  padding: 9px 12px; border-radius: 8px; cursor: pointer; font: inherit; font-weight: 500;
  transition: background 120ms, color 120ms;
}
.nav-btn:hover { background: #f2f4f7; color: var(--text); }
.nav-btn.is-active { background: var(--primary-soft); color: var(--primary); font-weight: 600; }
.sidebar-foot { display: flex; flex-direction: column; gap: 6px; border-top: 1px solid var(--border); padding-top: 14px; }
.main-wrap { min-width: 0; padding: 24px 28px 40px; max-width: 1240px; width: 100%; }
.topbar {
  display: flex; align-items: flex-start; justify-content: space-between;
  gap: 16px; margin-bottom: 18px; flex-wrap: wrap;
}
.topbar h1 { margin: 0; font-size: 22px; font-weight: 700; letter-spacing: -0.02em; }
.subtitle { margin: 4px 0 0; font-size: 13px; color: var(--text-soft); }
.topbar-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.notice {
  background: var(--warn-soft); color: var(--warn); border: 1px solid #fcd34d;
  padding: 10px 14px; border-radius: 8px; font-size: 13px; margin-bottom: 16px;
}
.content { display: flex; flex-direction: column; gap: 18px; }
.kpi-grid {
  display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px;
}
.kpi-card {
  background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius);
  padding: 16px 18px; box-shadow: var(--shadow);
}
.kpi-card.highlight-warn { border-color: #fde68a; background: #fffdf5; }
.kpi-card.highlight-ok { border-color: #a7f3d0; background: #f6fef9; }
.kpi-label { font-size: 12px; color: var(--text-soft); font-weight: 500; }
.kpi-value { margin-top: 6px; font-size: 24px; font-weight: 700; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; }
.kpi-value.warn { color: var(--warn); }
.kpi-value.ok { color: var(--ok); }
.kpi-hint { margin-top: 4px; font-size: 12px; color: var(--text-soft); }
.grid-2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
.card {
  background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius);
  padding: 18px; box-shadow: var(--shadow); min-width: 0;
}
.card-head {
  display: flex; align-items: center; justify-content: space-between;
  gap: 12px; margin-bottom: 14px; flex-wrap: wrap;
}
.card-title { margin: 0; font-size: 15px; font-weight: 600; }
.toolbar { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; margin-bottom: 14px; }
.input, .select, .textarea {
  font: inherit; color: var(--text); background: #fff;
  border: 1px solid var(--border-strong); border-radius: 8px;
  padding: 8px 11px; min-height: 36px; outline: none;
}
.input:focus, .select:focus, .textarea:focus { border-color: var(--primary); box-shadow: 0 0 0 3px rgba(15, 118, 110, 0.12); }
.search-input { flex: 1; min-width: 180px; }
.textarea { width: 100%; min-height: 72px; resize: vertical; }
.btn {
  font: inherit; font-weight: 500; border: 1px solid var(--border-strong);
  background: #fff; color: var(--text); border-radius: 8px;
  padding: 8px 14px; min-height: 36px; cursor: pointer;
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  transition: background 120ms, border-color 120ms;
  white-space: nowrap;
}
.btn:hover:not(:disabled) { background: #f9fafb; border-color: #98a2b3; }
.btn:disabled { opacity: 0.55; cursor: not-allowed; }
.btn-primary { background: var(--primary); border-color: var(--primary); color: #fff; }
.btn-primary:hover:not(:disabled) { background: var(--primary-hover); border-color: var(--primary-hover); }
.btn-subtle { background: #f8fafc; border-color: var(--border); color: var(--text-muted); font-size: 13px; padding: 6px 12px; min-height: 32px; }
.btn-sm { padding: 5px 10px; min-height: 30px; font-size: 12px; }
.btn-danger { background: var(--danger); border-color: var(--danger); color: #fff; }
.btn-danger:hover:not(:disabled) { background: #9f1239; }
.btn-ghost-danger { background: transparent; border-color: transparent; color: var(--danger); font-size: 13px; }
.btn-ghost-danger:hover:not(:disabled) { background: var(--danger-soft); }
.btn-block { width: 100%; }
.table-wrap { width: 100%; overflow-x: auto; }
table { width: 100%; border-collapse: collapse; font-size: 13px; }
th {
  text-align: left; color: var(--text-soft); font-weight: 600; font-size: 12px;
  padding: 10px 12px; border-bottom: 1px solid var(--border); white-space: nowrap;
}
td { padding: 11px 12px; border-bottom: 1px solid #f2f4f7; vertical-align: middle; }
tr:last-child td { border-bottom: 0; }
.num-col { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.row-actions { display: flex; gap: 6px; justify-content: flex-end; flex-wrap: nowrap; }
.tag {
  display: inline-block; font-size: 12px; font-weight: 500;
  padding: 2px 8px; border-radius: 6px; white-space: nowrap;
}
.tag-neutral { background: #f2f4f7; color: #344054; }
.tag-info { background: #eff6ff; color: #1d4ed8; }
.tag-ok { background: var(--ok-soft); color: var(--ok); }
.tag-warn { background: var(--warn-soft); color: var(--warn); }
.tag-danger { background: var(--danger-soft); color: var(--danger); }
.action-list { display: flex; flex-direction: column; gap: 10px; }
.action-item {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  padding: 12px 14px; border: 1px solid var(--border); border-radius: 8px; background: #fcfcfd;
  flex-wrap: wrap;
}
.action-main { min-width: 0; }
.action-title { font-weight: 600; font-size: 13px; }
.action-meta { font-size: 12px; color: var(--text-soft); margin-top: 2px; }
.empty {
  text-align: center; padding: 36px 20px; color: var(--text-soft);
  display: flex; flex-direction: column; align-items: center; gap: 10px;
}
.empty strong { color: var(--text); font-size: 15px; }
.empty-actions { display: flex; gap: 8px; flex-wrap: wrap; justify-content: center; margin-top: 4px; }
.form-grid { display: grid; gap: 12px; }
.form-row-2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.field { display: flex; flex-direction: column; gap: 5px; font-size: 13px; }
.field > span { font-weight: 500; color: var(--text-muted); }
.field-hint { font-size: 12px; color: var(--text-soft); }
.form-error {
  background: var(--danger-soft); color: var(--danger); border: 1px solid #fecdd3;
  border-radius: 8px; padding: 9px 12px; font-size: 13px;
}
.form-warn {
  background: var(--warn-soft); color: var(--warn); border: 1px solid #fde68a;
  border-radius: 8px; padding: 9px 12px; font-size: 13px;
}
.modal-backdrop {
  position: fixed; inset: 0; background: rgba(16, 24, 40, 0.45);
  display: grid; place-items: center; padding: 16px; z-index: 100;
}
.modal-backdrop[hidden] { display: none; }
.modal {
  background: var(--surface); border-radius: 12px; width: min(560px, 100%);
  max-height: 90vh; overflow-y: auto; border: 1px solid var(--border);
  box-shadow: 0 20px 50px rgba(16, 24, 40, 0.22);
}
.modal-head {
  display: flex; align-items: center; justify-content: space-between;
  padding: 16px 20px; border-bottom: 1px solid var(--border);
}
.modal-head h2 { margin: 0; font-size: 16px; font-weight: 700; }
.icon-btn {
  border: 0; background: transparent; font-size: 22px; line-height: 1;
  color: var(--text-soft); cursor: pointer; width: 32px; height: 32px; border-radius: 6px;
}
.icon-btn:hover { background: #f2f4f7; color: var(--text); }
.modal-body { padding: 18px 20px 20px; }
.modal-foot { display: flex; justify-content: flex-end; gap: 8px; margin-top: 16px; padding-top: 12px; border-top: 1px solid var(--border); }
.summary-strip {
  display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px;
  background: #f8fafc; border: 1px solid var(--border); border-radius: 8px; padding: 12px;
  margin-bottom: 14px;
}
.summary-strip-3 { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.s-label { font-size: 11px; color: var(--text-soft); }
.s-val { font-size: 15px; font-weight: 700; font-variant-numeric: tabular-nums; margin-top: 2px; }
.bar-list { display: flex; flex-direction: column; gap: 10px; }
.bar-row { display: grid; grid-template-columns: 128px minmax(0, 1fr) 96px; align-items: center; gap: 10px; font-size: 13px; }
.bar-track { height: 10px; background: #f2f4f7; border-radius: 99px; overflow: hidden; }
.bar-svg { display: block; width: 100%; height: 10px; }
.bar-svg-fill { fill: var(--primary); }
.bar-svg-fill.warn { fill: #d97706; }
.bar-svg-fill.neutral { fill: #98a2b3; }
.bar-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.val-ok { color: var(--ok); }
.val-warn { color: var(--warn); }
.val-soft { color: var(--text-soft); }
.val-ok-bold { color: var(--ok); font-weight: 600; }
.modal-msg { margin: 0 0 12px; color: #344054; }
.detail-meta { margin: 0 0 6px; font-size: 13px; color: var(--text-muted); }
.detail-meta-lg { margin: 0 0 14px; font-size: 13px; color: var(--text-muted); }
.detail-meta-soft { margin: 0 0 12px; font-size: 13px; color: var(--text-soft); }
.detail-meta-line { margin: 0 0 6px; font-size: 13px; }
.card-title-mb { margin-bottom: 8px; }
.card-head-tight { margin: 12px 0 8px; }
.link-title-btn {
  border: 0; background: transparent; padding: 0;
  color: var(--primary); font: inherit; font-weight: 600;
  cursor: pointer; text-align: left;
}
.link-title-btn:hover { text-decoration: underline; }
.chart-svg { width: 100%; height: 220px; display: block; }
.toast {
  position: fixed; left: 50%; bottom: 26px; transform: translateX(-50%);
  background: #101828; color: #fff; padding: 10px 16px; border-radius: 8px;
  font-size: 13px; z-index: 200; box-shadow: 0 10px 25px rgba(16, 24, 40, 0.25);
  max-width: calc(100vw - 32px);
}
.toast.is-error { background: var(--danger); }
.toast[hidden] { display: none; }
.mobile-nav { display: none; }
@media (max-width: 880px) {
  .app-shell { grid-template-columns: 1fr; }
  .sidebar { display: none; }
  .main-wrap { padding: 16px 14px 86px; }
  .kpi-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
  .kpi-value { font-size: 19px; }
  .grid-2 { grid-template-columns: 1fr; }
  .form-row-2 { grid-template-columns: 1fr; }
  .summary-strip, .summary-strip-3 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .bar-row { grid-template-columns: 96px minmax(0, 1fr) 88px; gap: 8px; }
  .table-wrap table { min-width: 520px; }
  .table-wrap th, .table-wrap td { padding: 9px 10px; white-space: nowrap; }
  .mobile-nav {
    position: fixed; left: 0; right: 0; bottom: 0;
    background: var(--surface); border-top: 1px solid var(--border);
    display: grid; grid-template-columns: repeat(5, 1fr);
    z-index: 50; padding: 6px 4px;
  }
  .m-nav-btn {
    border: 0; background: transparent; color: var(--text-soft);
    font: inherit; font-size: 12px; font-weight: 500;
    padding: 8px 4px; border-radius: 8px; cursor: pointer;
  }
  .m-nav-btn.is-active { background: var(--primary-soft); color: var(--primary); font-weight: 600; }
  .toast { bottom: 72px; }
}
`;
}

/**
 * 纯业务计算与渲染脚本（内嵌导出给单测直接执行验证，绝不联网）。
 */
export function renderStudioManagerAppJs(): string {
  return `(function () {
  "use strict";

  var STORAGE_KEY = "stagent_studio_manager_v1";
  var STATUS_LABEL = {
    pending: "待确认",
    in_progress: "进行中",
    completed: "已完成",
    cancelled: "已取消"
  };
  var STATUS_CLASS = {
    pending: "tag-warn",
    in_progress: "tag-info",
    completed: "tag-ok",
    cancelled: "tag-neutral"
  };
  var PAY_KIND_LABEL = {
    deposit: "定金",
    installment: "追加付款",
    final: "尾款"
  };
  var PAY_METHOD_LABEL = {
    wechat: "微信",
    alipay: "支付宝",
    bank: "银行转账",
    cash: "现金"
  };

  function todayStr() {
    var d = new Date();
    var m = String(d.getMonth() + 1).padStart(2, "0");
    var day = String(d.getDate()).padStart(2, "0");
    return d.getFullYear() + "-" + m + "-" + day;
  }

  function currentMonthStr() {
    return todayStr().slice(0, 7);
  }

  function uid(prefix) {
    return prefix + "_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 7);
  }

  function esc(v) {
    return String(v == null ? "" : v)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function toCents(raw) {
    var s = String(raw == null ? "" : raw).trim().replace(/[￥¥,，\\s]/g, "");
    if (!s) return NaN;
    if (!/^-?\\d+(?:\\.\\d{1,2})?$/.test(s)) return NaN;
    var n = Number(s);
    if (!Number.isFinite(n)) return NaN;
    return Math.round(n * 100);
  }

  function fmtMoney(cents) {
    var safe = Number.isFinite(cents) ? cents : 0;
    var neg = safe < 0 ? "-" : "";
    var abs = Math.abs(safe);
    var yuan = Math.floor(abs / 100);
    var fen = String(abs % 100).padStart(2, "0");
    return neg + "¥" + yuan.toLocaleString("zh-CN") + "." + fen;
  }

  function fmtYuanInput(cents) {
    return ((Number(cents) || 0) / 100).toFixed(2);
  }

  // ===== 纯业务聚合引擎（不重复计算、严格区分订单额与实际收款） =====
  function calcOrderFinance(order, payments) {
    var seen = {};
    var depositCents = 0;
    var additionalCents = 0;
    var orderPayments = [];
    for (var i = 0; i < payments.length; i++) {
      var p = payments[i];
      if (!p || p.orderId !== order.id || seen[p.id]) continue;
      seen[p.id] = true;
      var amt = Math.max(0, Math.round(Number(p.amountCents) || 0));
      orderPayments.push(p);
      if (p.kind === "deposit") depositCents += amt;
      else additionalCents += amt;
    }
    var totalCents = Math.max(0, Math.round(Number(order.amountCents) || 0));
    var paidCents = depositCents + additionalCents;
    var unpaidCents = order.status === "cancelled" ? 0 : Math.max(0, totalCents - paidCents);
    var payStatus = "unpaid";
    if (order.status === "cancelled") payStatus = "cancelled";
    else if (totalCents === 0) payStatus = "zero";
    else if (paidCents >= totalCents) payStatus = "paid";
    else if (paidCents > 0) payStatus = "partial";
    return {
      totalCents: totalCents,
      depositCents: depositCents,
      additionalCents: additionalCents,
      paidCents: paidCents,
      unpaidCents: unpaidCents,
      payStatus: payStatus,
      payments: orderPayments
    };
  }

  function lastNMonths(n, baseDateStr) {
    var base = baseDateStr ? new Date(baseDateStr + "T00:00:00") : new Date();
    var out = [];
    for (var i = n - 1; i >= 0; i--) {
      var d = new Date(base.getFullYear(), base.getMonth() - i, 1);
      var key = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0");
      var label = (d.getMonth() + 1) + "月";
      out.push({ key: key, label: label, cents: 0 });
    }
    return out;
  }

  function computeSummary(data, today) {
    var todayVal = today || todayStr();
    var month = todayVal.slice(0, 7);
    var customers = data.customers || [];
    var orders = data.orders || [];
    var payments = data.payments || [];

    var seenPay = {};
    var monthActualCents = 0;
    var totalActualCents = 0;
    var trend = lastNMonths(6, todayVal);
    var trendMap = {};
    trend.forEach(function (t) { trendMap[t.key] = t; });

    for (var i = 0; i < payments.length; i++) {
      var p = payments[i];
      if (!p || seenPay[p.id]) continue;
      seenPay[p.id] = true;
      var amt = Math.max(0, Math.round(Number(p.amountCents) || 0));
      totalActualCents += amt;
      var pm = String(p.date || "").slice(0, 7);
      if (pm === month) monthActualCents += amt;
      if (trendMap[pm]) trendMap[pm].cents += amt;
    }

    var activeOrders = 0;
    var pendingOrders = 0;
    var totalUnpaidCents = 0;
    var monthOrderCents = 0;
    var statusCounts = { pending: 0, in_progress: 0, completed: 0, cancelled: 0 };
    var customerStats = {};
    customers.forEach(function (c) {
      customerStats[c.id] = {
        customer: c,
        orderCount: 0,
        orderTotalCents: 0,
        paidCents: 0,
        unpaidCents: 0
      };
    });
    var actionItems = [];

    for (var j = 0; j < orders.length; j++) {
      var o = orders[j];
      var fin = calcOrderFinance(o, payments);
      statusCounts[o.status] = (statusCounts[o.status] || 0) + 1;
      if (o.status !== "cancelled") {
        activeOrders += 1;
        totalUnpaidCents += fin.unpaidCents;
        if (String(o.createdDate || "").slice(0, 7) === month) {
          monthOrderCents += fin.totalCents;
        }
        if (o.status === "pending" || o.status === "in_progress") {
          pendingOrders += 1;
        }
        var overdue = Boolean(o.dueDate && o.dueDate < todayVal && o.status !== "completed");
        if (overdue || fin.unpaidCents > 0 || o.status === "pending") {
          var reason = overdue
            ? "已超过交付日期"
            : fin.unpaidCents > 0
              ? "尚有未收款 " + fmtMoney(fin.unpaidCents)
              : "待确认接单";
          actionItems.push({
            order: o,
            finance: fin,
            overdue: overdue,
            reason: reason,
            priority: overdue ? 0 : fin.unpaidCents > 0 ? 1 : 2
          });
        }
      }
      if (customerStats[o.customerId]) {
        if (o.status !== "cancelled") {
          customerStats[o.customerId].orderCount += 1;
          customerStats[o.customerId].orderTotalCents += fin.totalCents;
          customerStats[o.customerId].unpaidCents += fin.unpaidCents;
        }
        customerStats[o.customerId].paidCents += fin.paidCents;
      }
    }

    actionItems.sort(function (a, b) {
      if (a.priority !== b.priority) return a.priority - b.priority;
      return b.finance.unpaidCents - a.finance.unpaidCents;
    });

    var ranking = Object.keys(customerStats)
      .map(function (id) { return customerStats[id]; })
      .sort(function (a, b) { return b.paidCents - a.paidCents || b.orderTotalCents - a.orderTotalCents; });

    return {
      customerCount: customers.length,
      activeOrderCount: activeOrders,
      pendingOrderCount: pendingOrders,
      totalUnpaidCents: totalUnpaidCents,
      monthActualCents: monthActualCents,
      monthOrderCents: monthOrderCents,
      totalActualCents: totalActualCents,
      statusCounts: statusCounts,
      ranking: ranking,
      actionItems: actionItems,
      trend: trend
    };
  }

  function validatePayment(order, payments, rawAmountCents) {
    if (!order) return "找不到对应订单";
    if (order.status === "cancelled") return "已取消的订单不能再记录收款";
    var fin = calcOrderFinance(order, payments);
    if (fin.totalCents === 0) return "该订单金额为 ¥0.00，无需记录收款";
    if (!Number.isFinite(rawAmountCents) || rawAmountCents <= 0) {
      return "请输入大于 0 的收款金额（例如 500 或 1200.50）";
    }
    if (fin.unpaidCents <= 0) return "该订单已经收齐全款，不能重复收款";
    if (rawAmountCents > fin.unpaidCents) {
      return "这笔金额超过未收金额，当前最多还可以收 " + fmtMoney(fin.unpaidCents);
    }
    return null;
  }

  // ===== 持久化存储（安全降级） =====
  var storageOk = true;
  function emptyData() {
    return { customers: [], orders: [], payments: [] };
  }
  function loadData() {
    try {
      var raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return emptyData();
      var parsed = JSON.parse(raw);
      return {
        customers: Array.isArray(parsed.customers) ? parsed.customers : [],
        orders: Array.isArray(parsed.orders) ? parsed.orders : [],
        payments: Array.isArray(parsed.payments) ? parsed.payments : []
      };
    } catch (_err) {
      storageOk = false;
      return emptyData();
    }
  }
  function saveData() {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state.data));
      storageOk = true;
    } catch (_err) {
      storageOk = false;
    }
    updateStorageNotice();
  }

  function updateStorageNotice() {
    var el = document.getElementById("storage-notice");
    if (!el) return;
    if (storageOk) {
      el.hidden = true;
      el.textContent = "";
    } else {
      el.hidden = false;
      el.textContent = "当前在隔离预览窗口中运行，刷新后不会保存；把本页单独打开到浏览器新标签页后，数据会自动保存在本机。";
    }
  }

  function buildSampleData() {
    var now = new Date();
    function ymOffset(monthsBack, day) {
      var d = new Date(now.getFullYear(), now.getMonth() - monthsBack, Math.min(day, 28));
      return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
    }
    var c1 = { id: uid("cus"), name: "林晓雨（甜品店）", contact: "微信 lin_xiaoyu / 13800001122", note: "老客户，喜欢简洁温暖风", createdAt: ymOffset(2, 5) };
    var c2 = { id: uid("cus"), name: "陈志远（咖啡馆）", contact: "13900003344", note: "通常先付 40% 定金", createdAt: ymOffset(1, 12) };
    var c3 = { id: uid("cus"), name: "周嘉敏（个人定制）", contact: "微信 zhou_jm", note: "急单较多", createdAt: ymOffset(0, 2) };

    var o1 = { id: uid("ord"), customerId: c1.id, title: "中秋礼盒包装设计", amountCents: 380000, createdDate: ymOffset(2, 8), dueDate: ymOffset(2, 22), status: "completed", note: "含 3 版初稿" };
    var o2 = { id: uid("ord"), customerId: c2.id, title: "门店菜单与海报排版", amountCents: 260000, createdDate: ymOffset(1, 14), dueDate: ymOffset(0, 25), status: "in_progress", note: "已交第一稿" };
    var o3 = { id: uid("ord"), customerId: c3.id, title: "品牌 Logo 翻新", amountCents: 450000, createdDate: ymOffset(0, 3), dueDate: ymOffset(0, 20), status: "in_progress", note: "需要先收定金开工" };
    var o4 = { id: uid("ord"), customerId: c1.id, title: "冬季新品插画", amountCents: 180000, createdDate: ymOffset(0, 6), dueDate: ymOffset(0, 18), status: "pending", note: "客户还在确认配色" };

    var payments = [
      { id: uid("pay"), orderId: o1.id, amountCents: 180000, kind: "deposit", method: "wechat", date: ymOffset(2, 8), note: "首付定金" },
      { id: uid("pay"), orderId: o1.id, amountCents: 200000, kind: "final", method: "wechat", date: ymOffset(1, 20), note: "验收结清" },
      { id: uid("pay"), orderId: o2.id, amountCents: 100000, kind: "deposit", method: "alipay", date: ymOffset(1, 15), note: "启动定金" },
      { id: uid("pay"), orderId: o3.id, amountCents: 150000, kind: "deposit", method: "bank", date: ymOffset(0, 4), note: "开工定金" }
    ];
    return { customers: [c1, c2, c3], orders: [o1, o2, o3, o4], payments: payments };
  }

  // ===== 应用状态 =====
  var state = {
    view: "dashboard",
    data: loadData(),
    customerQuery: "",
    orderQuery: "",
    orderStatusFilter: "all",
    orderPayFilter: "all",
    paymentQuery: ""
  };
  var toastTimer = null;

  function toast(msg, isError) {
    var el = document.getElementById("toast");
    if (!el) return;
    el.textContent = msg;
    el.className = isError ? "toast is-error" : "toast";
    el.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.hidden = true; }, 3200);
  }

  function findCustomer(id) {
    return state.data.customers.find(function (c) { return c.id === id; }) || null;
  }
  function findOrder(id) {
    return state.data.orders.find(function (o) { return o.id === id; }) || null;
  }

  function payTag(payStatus) {
    if (payStatus === "paid") return '<span class="tag tag-ok">已结清</span>';
    if (payStatus === "partial") return '<span class="tag tag-warn">部分收款</span>';
    if (payStatus === "zero") return '<span class="tag tag-neutral">无需收款</span>';
    if (payStatus === "cancelled") return '<span class="tag tag-neutral">已取消</span>';
    return '<span class="tag tag-danger">未收款</span>';
  }

  // ===== 模态框 =====
  function openModal(title, html, onMount) {
    var root = document.getElementById("modal-root");
    document.getElementById("modal-title").textContent = title;
    var body = document.getElementById("modal-body");
    body.innerHTML = html;
    root.hidden = false;
    if (onMount) onMount(body);
  }

  function closeModal() {
    var root = document.getElementById("modal-root");
    if (root) root.hidden = true;
  }

  function openConfirm(title, message, confirmLabel, onConfirm) {
    openModal(
      title,
      '<p class="modal-msg">' + esc(message) + '</p>' +
      '<div class="modal-foot">' +
      '<button type="button" class="btn" id="confirm-cancel">取消</button>' +
      '<button type="button" class="btn btn-danger" id="confirm-ok">' + esc(confirmLabel) + '</button>' +
      '</div>',
      function (body) {
        body.querySelector("#confirm-cancel").addEventListener("click", closeModal);
        body.querySelector("#confirm-ok").addEventListener("click", function () {
          closeModal();
          onConfirm();
        });
      }
    );
  }

  // ===== 表单弹窗：客户 / 订单 / 收款 =====
  function openCustomerForm(customer) {
    var isEdit = Boolean(customer);
    openModal(
      isEdit ? "编辑客户" : "新增客户",
      '<form id="cus-form" class="form-grid" novalidate>' +
      '<div id="cus-err" class="form-error" hidden></div>' +
      '<label class="field"><span>客户名称 *</span>' +
      '<input class="input" name="name" maxlength="60" placeholder="例如：林晓雨（甜品店）" value="' + esc(customer ? customer.name : "") + '" required /></label>' +
      '<label class="field"><span>联系方式（微信 / 电话）</span>' +
      '<input class="input" name="contact" maxlength="100" placeholder="方便以后联系或催尾款" value="' + esc(customer ? customer.contact : "") + '" /></label>' +
      '<label class="field"><span>备注</span>' +
      '<textarea class="textarea" name="note" maxlength="300" placeholder="比如客户偏好、结算习惯等">' + esc(customer ? customer.note : "") + '</textarea></label>' +
      '<div class="modal-foot">' +
      '<button type="button" class="btn" id="cus-cancel">取消</button>' +
      '<button type="submit" class="btn btn-primary" id="cus-submit">' + (isEdit ? "保存修改" : "添加客户") + '</button>' +
      '</div></form>',
      function (body) {
        body.querySelector("#cus-cancel").addEventListener("click", closeModal);
        var submitting = false;
        body.querySelector("#cus-form").addEventListener("submit", function (e) {
          e.preventDefault();
          if (submitting) return;
          var errEl = body.querySelector("#cus-err");
          var name = body.querySelector('[name="name"]').value.trim();
          var contact = body.querySelector('[name="contact"]').value.trim();
          var note = body.querySelector('[name="note"]').value.trim();
          if (!name) {
            errEl.textContent = "请填写客户名称。";
            errEl.hidden = false;
            return;
          }
          submitting = true;
          if (isEdit) {
            customer.name = name;
            customer.contact = contact;
            customer.note = note;
            toast("已更新客户「" + name + "」");
          } else {
            state.data.customers.unshift({ id: uid("cus"), name: name, contact: contact, note: note, createdAt: todayStr() });
            toast("已新增客户「" + name + "」");
          }
          saveData();
          closeModal();
          render();
        });
      }
    );
  }

  function openCustomerDetail(customerId) {
    var c = findCustomer(customerId);
    if (!c) return;
    var orders = state.data.orders.filter(function (o) { return o.customerId === c.id; });
    var orderTotal = 0, paidTotal = 0, unpaidTotal = 0;
    var rows = orders.map(function (o) {
      var fin = calcOrderFinance(o, state.data.payments);
      if (o.status !== "cancelled") {
        orderTotal += fin.totalCents;
        unpaidTotal += fin.unpaidCents;
      }
      paidTotal += fin.paidCents;
      return '<tr>' +
        '<td>' + esc(o.title) + '</td>' +
        '<td><span class="tag ' + STATUS_CLASS[o.status] + '">' + STATUS_LABEL[o.status] + '</span></td>' +
        '<td class="num-col">' + fmtMoney(fin.totalCents) + '</td>' +
        '<td class="num-col">' + fmtMoney(fin.paidCents) + '</td>' +
        '<td class="num-col">' + fmtMoney(fin.unpaidCents) + '</td>' +
        '</tr>';
    }).join("");
    openModal(
      c.name + " · 客户档案",
      '<div class="summary-strip summary-strip-3">' +
      '<div><div class="s-label">累计订单额（不含取消）</div><div class="s-val">' + fmtMoney(orderTotal) + '</div></div>' +
      '<div><div class="s-label">累计已收款</div><div class="s-val val-ok">' + fmtMoney(paidTotal) + '</div></div>' +
      '<div><div class="s-label">待收款</div><div class="s-val val-warn">' + fmtMoney(unpaidTotal) + '</div></div>' +
      '</div>' +
      '<p class="detail-meta">联系方式：' + esc(c.contact || "未填写") + '</p>' +
      '<p class="detail-meta-lg">备注：' + esc(c.note || "无") + '</p>' +
      '<h3 class="card-title card-title-mb">历史订单（' + orders.length + '）</h3>' +
      (orders.length === 0
        ? '<p class="field-hint">还没有关联订单。</p>'
        : '<div class="table-wrap"><table><thead><tr><th>订单名称</th><th>状态</th><th class="num-col">金额</th><th class="num-col">已收</th><th class="num-col">未收</th></tr></thead><tbody>' + rows + '</tbody></table></div>') +
      '<div class="modal-foot">' +
      '<button type="button" class="btn" id="cd-new-order">给该客户建订单</button>' +
      '<button type="button" class="btn btn-primary" id="cd-close">关闭</button>' +
      '</div>',
      function (body) {
        body.querySelector("#cd-close").addEventListener("click", closeModal);
        body.querySelector("#cd-new-order").addEventListener("click", function () {
          closeModal();
          openOrderForm(null, c.id);
        });
      }
    );
  }

  function openOrderForm(order, defaultCustomerId) {
    if (state.data.customers.length === 0) {
      toast("请先添加至少一位客户，再创建订单", true);
      openCustomerForm(null);
      return;
    }
    var isEdit = Boolean(order);
    var opts = state.data.customers.map(function (c) {
      var sel = (isEdit ? order.customerId === c.id : defaultCustomerId === c.id) ? " selected" : "";
      return '<option value="' + esc(c.id) + '"' + sel + '>' + esc(c.name) + '</option>';
    }).join("");
    openModal(
      isEdit ? "编辑订单" : "创建订单",
      '<form id="ord-form" class="form-grid" novalidate>' +
      '<div id="ord-err" class="form-error" hidden></div>' +
      '<label class="field"><span>客户 *</span><select class="select" name="customerId">' + opts + '</select></label>' +
      '<label class="field"><span>订单名称 *</span><input class="input" name="title" maxlength="80" placeholder="例如：品牌海报设计" value="' + esc(order ? order.title : "") + '" required /></label>' +
      '<div class="form-row-2">' +
      '<label class="field"><span>订单金额（元） *</span><input class="input" name="amount" type="text" inputmode="decimal" placeholder="例如 2800 或 0" value="' + (order ? fmtYuanInput(order.amountCents) : "") + '" /></label>' +
      '<label class="field"><span>订单状态</span><select class="select" name="status">' +
      ['pending', 'in_progress', 'completed', 'cancelled'].map(function (st) {
        var sel = (order ? order.status === st : st === 'in_progress') ? ' selected' : '';
        return '<option value="' + st + '"' + sel + '>' + STATUS_LABEL[st] + '</option>';
      }).join("") +
      '</select></label>' +
      '</div>' +
      '<div class="form-row-2">' +
      '<label class="field"><span>创建日期 *</span><input class="input" name="createdDate" type="date" value="' + esc(order ? order.createdDate : todayStr()) + '" /></label>' +
      '<label class="field"><span>计划交付日期</span><input class="input" name="dueDate" type="date" value="' + esc(order ? order.dueDate : "") + '" /></label>' +
      '</div>' +
      '<label class="field"><span>备注</span><textarea class="textarea" name="note" maxlength="300" placeholder="交付要求、约定付款节点等">' + esc(order ? order.note : "") + '</textarea></label>' +
      '<div id="ord-zero-hint" class="form-warn" hidden>金额为 ¥0.00（免费/返修单），不会计入待收款。</div>' +
      '<div class="modal-foot">' +
      '<button type="button" class="btn" id="ord-cancel">取消</button>' +
      '<button type="submit" class="btn btn-primary">' + (isEdit ? "保存订单" : "创建订单") + '</button>' +
      '</div></form>',
      function (body) {
        body.querySelector("#ord-cancel").addEventListener("click", closeModal);
        var amtInput = body.querySelector('[name="amount"]');
        var zeroHint = body.querySelector("#ord-zero-hint");
        amtInput.addEventListener("input", function () {
          var c = toCents(amtInput.value);
          zeroHint.hidden = c !== 0;
        });
        var submitting = false;
        body.querySelector("#ord-form").addEventListener("submit", function (e) {
          e.preventDefault();
          if (submitting) return;
          var errEl = body.querySelector("#ord-err");
          var customerId = body.querySelector('[name="customerId"]').value;
          var title = body.querySelector('[name="title"]').value.trim();
          var amountCents = toCents(amtInput.value);
          var status = body.querySelector('[name="status"]').value;
          var createdDate = body.querySelector('[name="createdDate"]').value || todayStr();
          var dueDate = body.querySelector('[name="dueDate"]').value;
          var note = body.querySelector('[name="note"]').value.trim();

          if (!customerId || !findCustomer(customerId)) {
            errEl.textContent = "请选择一位有效客户。"; errEl.hidden = false; return;
          }
          if (!title) {
            errEl.textContent = "请填写订单名称。"; errEl.hidden = false; return;
          }
          if (!Number.isFinite(amountCents) || amountCents < 0) {
            errEl.textContent = "请填写正确的订单金额（不能为负数，最多两位小数）。"; errEl.hidden = false; return;
          }
          if (dueDate && dueDate < createdDate) {
            errEl.textContent = "交付日期不能早于创建日期。"; errEl.hidden = false; return;
          }
          if (isEdit) {
            var fin = calcOrderFinance(order, state.data.payments);
            if (status !== "cancelled" && amountCents < fin.paidCents) {
              errEl.textContent = "订单金额不能低于已收款总额（" + fmtMoney(fin.paidCents) + "），如需调整请先核对收款记录。";
              errEl.hidden = false;
              return;
            }
          }
          submitting = true;
          if (isEdit) {
            order.customerId = customerId;
            order.title = title;
            order.amountCents = amountCents;
            order.status = status;
            order.createdDate = createdDate;
            order.dueDate = dueDate;
            order.note = note;
            toast("已更新订单「" + title + "」");
          } else {
            state.data.orders.unshift({
              id: uid("ord"),
              customerId: customerId,
              title: title,
              amountCents: amountCents,
              createdDate: createdDate,
              dueDate: dueDate,
              status: status,
              note: note
            });
            toast("已创建订单「" + title + "」");
          }
          saveData();
          closeModal();
          render();
        });
      }
    );
  }

  function openPaymentForm(orderId) {
    var order = findOrder(orderId);
    if (!order) return;
    var fin = calcOrderFinance(order, state.data.payments);
    var errInit = order.status === "cancelled"
      ? "已取消的订单不能再记录收款。"
      : fin.totalCents === 0
        ? "该订单金额为 ¥0.00，无需记录收款。"
        : fin.unpaidCents <= 0
          ? "该订单已经收齐全款，不能重复收款。"
          : "";
    if (errInit) {
      toast(errInit, true);
      return;
    }
    var defaultKind = fin.paidCents === 0 ? "deposit" : "final";
    var cus = findCustomer(order.customerId);
    openModal(
      "记录收款 · " + order.title,
      '<div class="summary-strip">' +
      '<div><div class="s-label">订单总额</div><div class="s-val">' + fmtMoney(fin.totalCents) + '</div></div>' +
      '<div><div class="s-label">已收定金</div><div class="s-val">' + fmtMoney(fin.depositCents) + '</div></div>' +
      '<div><div class="s-label">追加/尾款</div><div class="s-val">' + fmtMoney(fin.additionalCents) + '</div></div>' +
      '<div><div class="s-label">尚未收款</div><div class="s-val val-warn">' + fmtMoney(fin.unpaidCents) + '</div></div>' +
      '</div>' +
      '<p class="detail-meta-soft">客户：' + esc(cus ? cus.name : "未知客户") + '</p>' +
      '<form id="pay-form" class="form-grid" novalidate>' +
      '<div id="pay-err" class="form-error" hidden></div>' +
      '<div class="form-row-2">' +
      '<label class="field"><span>本次收款金额（元） *</span>' +
      '<input class="input" name="amount" type="text" inputmode="decimal" value="' + fmtYuanInput(fin.unpaidCents) + '" /></label>' +
      '<label class="field"><span>款项类型</span><select class="select" name="kind">' +
      '<option value="deposit"' + (defaultKind === "deposit" ? " selected" : "") + '>定金</option>' +
      '<option value="installment">追加付款</option>' +
      '<option value="final"' + (defaultKind === "final" ? " selected" : "") + '>尾款</option>' +
      '</select></label>' +
      '</div>' +
      '<div class="form-row-2">' +
      '<label class="field"><span>收款方式</span><select class="select" name="method">' +
      '<option value="wechat">微信</option><option value="alipay">支付宝</option><option value="bank">银行转账</option><option value="cash">现金</option>' +
      '</select></label>' +
      '<label class="field"><span>收款日期 *</span><input class="input" name="date" type="date" value="' + todayStr() + '" /></label>' +
      '</div>' +
      '<label class="field"><span>备注</span><input class="input" name="note" maxlength="120" placeholder="例如：微信转账截图已保存" /></label>' +
      '<div class="modal-foot">' +
      '<button type="button" class="btn" id="pay-cancel">取消</button>' +
      '<button type="submit" class="btn btn-primary">确认记账</button>' +
      '</div></form>',
      function (body) {
        body.querySelector("#pay-cancel").addEventListener("click", closeModal);
        var submitting = false;
        body.querySelector("#pay-form").addEventListener("submit", function (e) {
          e.preventDefault();
          if (submitting) return;
          var errEl = body.querySelector("#pay-err");
          var amountCents = toCents(body.querySelector('[name="amount"]').value);
          var problem = validatePayment(order, state.data.payments, amountCents);
          if (problem) {
            errEl.textContent = problem;
            errEl.hidden = false;
            return;
          }
          submitting = true;
          var kind = body.querySelector('[name="kind"]').value;
          var method = body.querySelector('[name="method"]').value;
          var date = body.querySelector('[name="date"]').value || todayStr();
          var note = body.querySelector('[name="note"]').value.trim();
          state.data.payments.unshift({
            id: uid("pay"),
            orderId: order.id,
            amountCents: amountCents,
            kind: kind,
            method: method,
            date: date,
            note: note
          });
          saveData();
          closeModal();
          toast("已记录收款 " + fmtMoney(amountCents));
          render();
        });
      }
    );
  }

  function openOrderDetail(orderId) {
    var order = findOrder(orderId);
    if (!order) return;
    var cus = findCustomer(order.customerId);
    var fin = calcOrderFinance(order, state.data.payments);
    var payRows = fin.payments.map(function (p) {
      return '<tr>' +
        '<td>' + esc(p.date) + '</td>' +
        '<td>' + esc(PAY_KIND_LABEL[p.kind] || p.kind) + '</td>' +
        '<td>' + esc(PAY_METHOD_LABEL[p.method] || p.method) + '</td>' +
        '<td class="num-col">' + fmtMoney(p.amountCents) + '</td>' +
        '<td>' + esc(p.note || "-") + '</td>' +
        '<td class="num-col"><button type="button" class="btn btn-sm btn-ghost-danger" data-del-pay="' + esc(p.id) + '">删除</button></td>' +
        '</tr>';
    }).join("");
    openModal(
      "订单详情 · " + order.title,
      '<div class="summary-strip">' +
      '<div><div class="s-label">订单总金额</div><div class="s-val">' + fmtMoney(fin.totalCents) + '</div></div>' +
      '<div><div class="s-label">已收定金</div><div class="s-val">' + fmtMoney(fin.depositCents) + '</div></div>' +
      '<div><div class="s-label">追加/尾款</div><div class="s-val">' + fmtMoney(fin.additionalCents) + '</div></div>' +
      '<div><div class="s-label">尚未收款</div><div class="s-val ' + (fin.unpaidCents > 0 ? "val-warn" : "val-ok") + '">' + fmtMoney(fin.unpaidCents) + '</div></div>' +
      '</div>' +
      '<p class="detail-meta-line">客户：<strong>' + esc(cus ? cus.name : "未知客户") + '</strong> · 状态：<span class="tag ' + STATUS_CLASS[order.status] + '">' + STATUS_LABEL[order.status] + '</span> · 收款：' + payTag(fin.payStatus) + '</p>' +
      '<p class="detail-meta-soft">创建：' + esc(order.createdDate) + ' · 交付：' + esc(order.dueDate || "未设置") + (order.note ? " · 备注：" + esc(order.note) : "") + '</p>' +
      '<div class="card-head card-head-tight"><h3 class="card-title">收款明细（' + fin.payments.length + ' 笔，已收 ' + fmtMoney(fin.paidCents) + '）</h3>' +
      (order.status !== "cancelled" && fin.unpaidCents > 0 ? '<button type="button" class="btn btn-sm btn-primary" id="od-add-pay">记录收款</button>' : '') +
      '</div>' +
      (fin.payments.length === 0
        ? '<p class="field-hint">目前还没有收到任何款项（未收款不会计入实际收入）。</p>'
        : '<div class="table-wrap"><table><thead><tr><th>日期</th><th>类型</th><th>方式</th><th class="num-col">金额</th><th>备注</th><th class="num-col">操作</th></tr></thead><tbody>' + payRows + '</tbody></table></div>') +
      '<div class="modal-foot">' +
      '<button type="button" class="btn" id="od-edit">编辑订单</button>' +
      '<button type="button" class="btn btn-primary" id="od-close">关闭</button>' +
      '</div>',
      function (body) {
        body.querySelector("#od-close").addEventListener("click", closeModal);
        body.querySelector("#od-edit").addEventListener("click", function () { closeModal(); openOrderForm(order); });
        var addPayBtn = body.querySelector("#od-add-pay");
        if (addPayBtn) addPayBtn.addEventListener("click", function () { closeModal(); openPaymentForm(order.id); });
        body.querySelectorAll("[data-del-pay]").forEach(function (btn) {
          btn.addEventListener("click", function () {
            var pid = btn.getAttribute("data-del-pay");
            openConfirm("删除收款记录", "确定删除这笔收款记录吗？删除后订单未收金额和本月实际收款都会重新计算。", "确认删除", function () {
              state.data.payments = state.data.payments.filter(function (p) { return p.id !== pid; });
              saveData();
              toast("已删除收款记录");
              render();
            });
          });
        });
      }
    );
  }

  // ===== 视图渲染 =====
  function renderDashboard(sum) {
    var recent = state.data.orders.slice(0, 6);
    var actionsHtml = sum.actionItems.length === 0
      ? '<div class="empty"><strong>今天没有需要催办的订单</strong><span>所有有效订单都已经结清，或者还没有创建订单。</span></div>'
      : '<div class="action-list">' + sum.actionItems.slice(0, 6).map(function (item) {
          var cus = findCustomer(item.order.customerId);
          return '<div class="action-item">' +
            '<div class="action-main">' +
            '<div class="action-title">' + esc(item.order.title) + ' <span class="tag ' + (item.overdue ? "tag-danger" : item.finance.unpaidCents > 0 ? "tag-warn" : "tag-neutral") + '">' + esc(item.reason) + '</span></div>' +
            '<div class="action-meta">' + esc(cus ? cus.name : "未知客户") + ' · 总额 ' + fmtMoney(item.finance.totalCents) + ' · 已收 ' + fmtMoney(item.finance.paidCents) + '</div>' +
            '</div>' +
            '<div class="row-actions">' +
            (item.finance.unpaidCents > 0 ? '<button type="button" class="btn btn-sm btn-primary" data-pay-order="' + esc(item.order.id) + '">记录收款</button>' : '') +
            '<button type="button" class="btn btn-sm" data-view-order="' + esc(item.order.id) + '">查看</button>' +
            '</div></div>';
        }).join("") + '</div>';

    var recentHtml = recent.length === 0
      ? '<div class="empty"><strong>还没有任何订单</strong><span>先加一位客户并创建第一笔订单，或者导入示例数据看看效果。</span><div class="empty-actions"><button type="button" class="btn btn-primary" id="empty-add-cus">新增第一位客户</button><button type="button" class="btn" id="empty-seed">导入示例数据</button></div></div>'
      : '<div class="table-wrap"><table><thead><tr><th>订单</th><th>客户</th><th>状态</th><th class="num-col">订单额</th><th class="num-col">未收</th></tr></thead><tbody>' +
        recent.map(function (o) {
          var cus = findCustomer(o.customerId);
          var fin = calcOrderFinance(o, state.data.payments);
          return '<tr>' +
            '<td><button type="button" class="link-title-btn" data-view-order="' + esc(o.id) + '">' + esc(o.title) + '</button></td>' +
            '<td>' + esc(cus ? cus.name : "未知") + '</td>' +
            '<td><span class="tag ' + STATUS_CLASS[o.status] + '">' + STATUS_LABEL[o.status] + '</span></td>' +
            '<td class="num-col">' + fmtMoney(fin.totalCents) + '</td>' +
            '<td class="num-col ' + (fin.unpaidCents > 0 ? "val-warn" : "val-soft") + '">' + fmtMoney(fin.unpaidCents) + '</td>' +
            '</tr>';
        }).join("") + '</tbody></table></div>';

    return '<section class="kpi-grid">' +
      '<div class="kpi-card highlight-ok"><div class="kpi-label">本月实际收款</div><div class="kpi-value ok">' + fmtMoney(sum.monthActualCents) + '</div><div class="kpi-hint">只统计本月真实到账，不含未收</div></div>' +
      '<div class="kpi-card highlight-warn"><div class="kpi-label">待收款总额</div><div class="kpi-value warn">' + fmtMoney(sum.totalUnpaidCents) + '</div><div class="kpi-hint">已剔除已取消订单</div></div>' +
      '<div class="kpi-card"><div class="kpi-label">本月订单金额</div><div class="kpi-value">' + fmtMoney(sum.monthOrderCents) + '</div><div class="kpi-hint">本月新接有效订单总额</div></div>' +
      '<div class="kpi-card"><div class="kpi-label">客户总数</div><div class="kpi-value">' + sum.customerCount + '</div><div class="kpi-hint">已记录的客户档案</div></div>' +
      '<div class="kpi-card"><div class="kpi-label">当前有效订单</div><div class="kpi-value">' + sum.activeOrderCount + '</div><div class="kpi-hint">不含已取消订单</div></div>' +
      '<div class="kpi-card"><div class="kpi-label">待完成订单</div><div class="kpi-value">' + sum.pendingOrderCount + '</div><div class="kpi-hint">待确认 + 进行中</div></div>' +
      '</section>' +
      '<div class="grid-2">' +
      '<section class="card"><div class="card-head"><h2 class="card-title">需要处理的事项</h2><span class="tag tag-warn">' + sum.actionItems.length + ' 项</span></div>' + actionsHtml + '</section>' +
      '<section class="card"><div class="card-head"><h2 class="card-title">最近订单</h2><button type="button" class="btn btn-sm" id="dash-go-orders">全部订单</button></div>' + recentHtml + '</section>' +
      '</div>';
  }

  function renderCustomers() {
    var q = state.customerQuery.trim().toLowerCase();
    var list = state.data.customers.filter(function (c) {
      if (!q) return true;
      return (c.name + " " + (c.contact || "") + " " + (c.note || "")).toLowerCase().indexOf(q) >= 0;
    });
    var body = list.length === 0
      ? (state.data.customers.length === 0
        ? '<div class="empty"><strong>还没有客户记录</strong><span>把常来找你做东西的客户记在这里，以后不怕在微信里翻不到。</span><div class="empty-actions"><button type="button" class="btn btn-primary" id="empty-add-cus">新增第一位客户</button></div></div>'
        : '<div class="empty"><strong>没有匹配的客户</strong><span>换个关键词试试。</span></div>')
      : '<div class="table-wrap"><table><thead><tr><th>客户</th><th>联系方式</th><th>备注</th><th class="num-col">订单数</th><th class="num-col">累计实收</th><th class="num-col">操作</th></tr></thead><tbody>' +
        list.map(function (c) {
          var orders = state.data.orders.filter(function (o) { return o.customerId === c.id; });
          var paid = 0;
          orders.forEach(function (o) { paid += calcOrderFinance(o, state.data.payments).paidCents; });
          var validCount = orders.filter(function (o) { return o.status !== "cancelled"; }).length;
          return '<tr>' +
            '<td><strong>' + esc(c.name) + '</strong></td>' +
            '<td>' + esc(c.contact || "-") + '</td>' +
            '<td>' + esc(c.note || "-") + '</td>' +
            '<td class="num-col">' + validCount + '</td>' +
            '<td class="num-col">' + fmtMoney(paid) + '</td>' +
            '<td class="num-col"><div class="row-actions">' +
            '<button type="button" class="btn btn-sm" data-view-cus="' + esc(c.id) + '">档案</button>' +
            '<button type="button" class="btn btn-sm" data-edit-cus="' + esc(c.id) + '">编辑</button>' +
            '<button type="button" class="btn btn-sm btn-ghost-danger" data-del-cus="' + esc(c.id) + '">删除</button>' +
            '</div></td></tr>';
        }).join("") + '</tbody></table></div>';

    return '<section class="card">' +
      '<div class="toolbar">' +
      '<input class="input search-input" id="cus-search" aria-label="搜索客户" placeholder="搜索客户姓名、微信、电话或备注" value="' + esc(state.customerQuery) + '" />' +
      '</div>' + body + '</section>';
  }

  function renderOrders() {
    var q = state.orderQuery.trim().toLowerCase();
    var list = state.data.orders.filter(function (o) {
      if (state.orderStatusFilter !== "all" && o.status !== state.orderStatusFilter) return false;
      var fin = calcOrderFinance(o, state.data.payments);
      if (state.orderPayFilter !== "all" && fin.payStatus !== state.orderPayFilter) return false;
      if (!q) return true;
      var cus = findCustomer(o.customerId);
      return (o.title + " " + (cus ? cus.name : "") + " " + (o.note || "")).toLowerCase().indexOf(q) >= 0;
    });

    var body = list.length === 0
      ? (state.data.orders.length === 0
        ? '<div class="empty"><strong>还没有订单</strong><span>创建订单后可以记录定金、追加付款和尾款。</span><div class="empty-actions"><button type="button" class="btn btn-primary" id="empty-add-ord">创建第一笔订单</button></div></div>'
        : '<div class="empty"><strong>没有符合条件的订单</strong><span>可以清空筛选条件再看一遍。</span></div>')
      : '<div class="table-wrap"><table><thead><tr><th>订单名称</th><th>客户</th><th>状态</th><th>收款状态</th><th class="num-col">总额</th><th class="num-col">已收</th><th class="num-col">未收</th><th class="num-col">操作</th></tr></thead><tbody>' +
        list.map(function (o) {
          var cus = findCustomer(o.customerId);
          var fin = calcOrderFinance(o, state.data.payments);
          return '<tr>' +
            '<td><strong>' + esc(o.title) + '</strong><div class="field-hint">交付：' + esc(o.dueDate || "未设") + '</div></td>' +
            '<td>' + esc(cus ? cus.name : "未知") + '</td>' +
            '<td><span class="tag ' + STATUS_CLASS[o.status] + '">' + STATUS_LABEL[o.status] + '</span></td>' +
            '<td>' + payTag(fin.payStatus) + '</td>' +
            '<td class="num-col">' + fmtMoney(fin.totalCents) + '</td>' +
            '<td class="num-col val-ok">' + fmtMoney(fin.paidCents) + '</td>' +
            '<td class="num-col ' + (fin.unpaidCents > 0 ? "val-warn" : "val-soft") + '">' + fmtMoney(fin.unpaidCents) + '</td>' +
            '<td class="num-col"><div class="row-actions">' +
            (o.status !== "cancelled" && fin.unpaidCents > 0 ? '<button type="button" class="btn btn-sm btn-primary" data-pay-order="' + esc(o.id) + '">收款</button>' : '') +
            '<button type="button" class="btn btn-sm" data-view-order="' + esc(o.id) + '">详情</button>' +
            '<button type="button" class="btn btn-sm" data-edit-order="' + esc(o.id) + '">编辑</button>' +
            '<button type="button" class="btn btn-sm btn-ghost-danger" data-del-order="' + esc(o.id) + '">删除</button>' +
            '</div></td></tr>';
        }).join("") + '</tbody></table></div>';

    return '<section class="card">' +
      '<div class="toolbar">' +
      '<input class="input search-input" id="ord-search" aria-label="搜索订单" placeholder="搜索订单名称、客户或备注" value="' + esc(state.orderQuery) + '" />' +
      '<select class="select" id="ord-status-filter" aria-label="按订单状态筛选">' +
      '<option value="all"' + (state.orderStatusFilter === "all" ? " selected" : "") + '>全部状态</option>' +
      '<option value="pending"' + (state.orderStatusFilter === "pending" ? " selected" : "") + '>待确认</option>' +
      '<option value="in_progress"' + (state.orderStatusFilter === "in_progress" ? " selected" : "") + '>进行中</option>' +
      '<option value="completed"' + (state.orderStatusFilter === "completed" ? " selected" : "") + '>已完成</option>' +
      '<option value="cancelled"' + (state.orderStatusFilter === "cancelled" ? " selected" : "") + '>已取消</option>' +
      '</select>' +
      '<select class="select" id="ord-pay-filter" aria-label="按收款状态筛选">' +
      '<option value="all"' + (state.orderPayFilter === "all" ? " selected" : "") + '>全部收款</option>' +
      '<option value="unpaid"' + (state.orderPayFilter === "unpaid" ? " selected" : "") + '>未收款</option>' +
      '<option value="partial"' + (state.orderPayFilter === "partial" ? " selected" : "") + '>部分收款</option>' +
      '<option value="paid"' + (state.orderPayFilter === "paid" ? " selected" : "") + '>已结清</option>' +
      '</select>' +
      '</div>' + body + '</section>';
  }

  function renderPayments(sum) {
    var q = state.paymentQuery.trim().toLowerCase();
    var list = state.data.payments.filter(function (p) {
      if (!q) return true;
      var o = findOrder(p.orderId);
      var c = o ? findCustomer(o.customerId) : null;
      return ((o ? o.title : "") + " " + (c ? c.name : "") + " " + (p.note || "")).toLowerCase().indexOf(q) >= 0;
    });
    var rows = list.map(function (p) {
      var o = findOrder(p.orderId);
      var c = o ? findCustomer(o.customerId) : null;
      return '<tr>' +
        '<td>' + esc(p.date) + '</td>' +
        '<td>' + esc(o ? o.title : "已删除订单") + '</td>' +
        '<td>' + esc(c ? c.name : "-") + '</td>' +
        '<td><span class="tag tag-neutral">' + esc(PAY_KIND_LABEL[p.kind] || p.kind) + '</span></td>' +
        '<td>' + esc(PAY_METHOD_LABEL[p.method] || p.method) + '</td>' +
        '<td class="num-col val-ok-bold">' + fmtMoney(p.amountCents) + '</td>' +
        '<td>' + esc(p.note || "-") + '</td>' +
        '<td class="num-col"><button type="button" class="btn btn-sm btn-ghost-danger" data-del-pay="' + esc(p.id) + '">删除</button></td>' +
        '</tr>';
    }).join("");

    return '<section class="kpi-grid">' +
      '<div class="kpi-card highlight-ok"><div class="kpi-label">本月实际收款</div><div class="kpi-value ok">' + fmtMoney(sum.monthActualCents) + '</div><div class="kpi-hint">只统计已到账记录</div></div>' +
      '<div class="kpi-card"><div class="kpi-label">累计已收款</div><div class="kpi-value">' + fmtMoney(sum.totalActualCents) + '</div><div class="kpi-hint">共 ' + state.data.payments.length + ' 笔收款</div></div>' +
      '<div class="kpi-card highlight-warn"><div class="kpi-label">待收款总额</div><div class="kpi-value warn">' + fmtMoney(sum.totalUnpaidCents) + '</div><div class="kpi-hint">未收部分不会计入收入</div></div>' +
      '</section>' +
      '<section class="card">' +
      '<div class="toolbar"><input class="input search-input" id="pay-search" aria-label="搜索收款记录" placeholder="搜索订单、客户或收款备注" value="' + esc(state.paymentQuery) + '" /></div>' +
      (list.length === 0
        ? '<div class="empty"><strong>暂无收款记录</strong><span>在「订单管理」或「工作台」点「收款」即可分笔记录定金、追加付款和尾款。</span></div>'
        : '<div class="table-wrap"><table><thead><tr><th>收款日期</th><th>订单</th><th>客户</th><th>类型</th><th>方式</th><th class="num-col">金额</th><th>备注</th><th class="num-col">操作</th></tr></thead><tbody>' + rows + '</tbody></table></div>') +
      '</section>';
  }

  function renderTrendSvg(trend) {
    var maxVal = 0;
    trend.forEach(function (t) { if (t.cents > maxVal) maxVal = t.cents; });
    if (maxVal === 0) maxVal = 10000;
    var w = 820, h = 210, padL = 36, padR = 24, padT = 28, padB = 34;
    var innerW = w - padL - padR;
    var innerH = h - padT - padB;
    var step = innerW / trend.length;
    var barW = Math.min(56, step * 0.48);
    var bars = trend.map(function (t, i) {
      var bh = Math.round((t.cents / maxVal) * innerH);
      var x = padL + i * step + (step - barW) / 2;
      var y = padT + innerH - bh;
      var amtLabel = t.cents > 0 ? "¥" + Math.round(t.cents / 100).toLocaleString("zh-CN") : "¥0";
      return '<rect x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + barW.toFixed(1) + '" height="' + Math.max(2, bh).toFixed(1) + '" rx="5" fill="' + (t.cents > 0 ? "#0f766e" : "#e4e7ec") + '"></rect>' +
        '<text x="' + (x + barW / 2).toFixed(1) + '" y="' + (y - 6).toFixed(1) + '" text-anchor="middle" font-size="11" fill="#344054">' + amtLabel + '</text>' +
        '<text x="' + (x + barW / 2).toFixed(1) + '" y="' + (h - 10).toFixed(1) + '" text-anchor="middle" font-size="12" fill="#667085">' + esc(t.label) + '</text>';
    }).join("");
    return '<svg viewBox="0 0 ' + w + ' ' + h + '" class="chart-svg" role="img" aria-label="最近 6 个月实际收款趋势图">' +
      '<line x1="' + padL + '" y1="' + (padT + innerH) + '" x2="' + (w - padR) + '" y2="' + (padT + innerH) + '" stroke="#e4e7ec" />' +
      bars + '</svg>';
  }

  function renderStats(sum) {
    var totalOrders = state.data.orders.length || 1;
    var statusRows = [
      { key: "pending", label: "待确认", cls: "warn" },
      { key: "in_progress", label: "进行中", cls: "" },
      { key: "completed", label: "已完成", cls: "" },
      { key: "cancelled", label: "已取消", cls: "neutral" }
    ].map(function (it) {
      var cnt = sum.statusCounts[it.key] || 0;
      var pct = Math.round((cnt / totalOrders) * 100);
      return '<div class="bar-row"><span>' + it.label + '</span>' +
        '<div class="bar-track"><svg class="bar-svg" viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true"><rect class="bar-svg-fill ' + it.cls + '" x="0" y="0" width="' + pct + '" height="10"></rect></svg></div>' +
        '<span class="num-col">' + cnt + ' 单（' + pct + '%）</span></div>';
    }).join("");

    var maxCusPaid = Math.max(1, sum.ranking[0] ? sum.ranking[0].paidCents : 1);
    var rankingHtml = sum.ranking.length === 0
      ? '<p class="field-hint">暂无客户消费数据。</p>'
      : '<div class="bar-list">' + sum.ranking.slice(0, 8).map(function (r) {
          var pct = Math.round((r.paidCents / maxCusPaid) * 100);
          return '<div class="bar-row"><span class="bar-label" title="' + esc(r.customer.name) + '">' + esc(r.customer.name) + '</span>' +
            '<div class="bar-track"><svg class="bar-svg" viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true"><rect class="bar-svg-fill" x="0" y="0" width="' + pct + '" height="10"></rect></svg></div>' +
            '<span class="num-col">' + fmtMoney(r.paidCents) + '</span></div>';
        }).join("") + '</div>';

    return '<section class="kpi-grid">' +
      '<div class="kpi-card highlight-ok"><div class="kpi-label">本月实际收款</div><div class="kpi-value ok">' + fmtMoney(sum.monthActualCents) + '</div><div class="kpi-hint">按收款日期统计</div></div>' +
      '<div class="kpi-card"><div class="kpi-label">本月订单金额</div><div class="kpi-value">' + fmtMoney(sum.monthOrderCents) + '</div><div class="kpi-hint">按创建日期统计（不含取消）</div></div>' +
      '<div class="kpi-card highlight-warn"><div class="kpi-label">未收款总额</div><div class="kpi-value warn">' + fmtMoney(sum.totalUnpaidCents) + '</div><div class="kpi-hint">所有未结清有效订单</div></div>' +
      '</section>' +
      '<section class="card"><div class="card-head"><h2 class="card-title">最近 6 个月实际收款趋势</h2><span class="field-hint">数据来自真实收款记录</span></div>' + renderTrendSvg(sum.trend) + '</section>' +
      '<div class="grid-2">' +
      '<section class="card"><div class="card-head"><h2 class="card-title">客户消费排行（按实收）</h2></div>' + rankingHtml + '</section>' +
      '<section class="card"><div class="card-head"><h2 class="card-title">订单完成情况</h2></div><div class="bar-list">' + statusRows + '</div></section>' +
      '</div>';
  }

  function render() {
    var titles = {
      dashboard: ["工作台", "打开就知道今天要收哪些款、处理哪些单"],
      customers: ["客户管理", "集中记录客户联系方式、历史订单与累计消费"],
      orders: ["订单管理", "清晰管理订单状态、总额、已收定金和未收尾款"],
      payments: ["收款记录", "每一笔定金、追加付款和尾款都单独留痕，不重复算"],
      stats: ["经营统计", "所有数字实时来自你的真实经营数据"]
    };
    document.getElementById("page-title").textContent = titles[state.view][0];
    document.getElementById("page-subtitle").textContent = titles[state.view][1];

    document.querySelectorAll("[data-view]").forEach(function (btn) {
      btn.classList.toggle("is-active", btn.getAttribute("data-view") === state.view);
    });

    var topbarActions = document.getElementById("topbar-actions");
    if (state.view === "customers") {
      topbarActions.innerHTML = '<button type="button" class="btn btn-primary" id="top-add-cus">新增客户</button>';
      topbarActions.querySelector("#top-add-cus").addEventListener("click", function () { openCustomerForm(null); });
    } else if (state.view === "orders") {
      topbarActions.innerHTML = '<button type="button" class="btn btn-primary" id="top-add-ord">创建订单</button>';
      topbarActions.querySelector("#top-add-ord").addEventListener("click", function () { openOrderForm(null); });
    } else {
      topbarActions.innerHTML =
        '<button type="button" class="btn" id="top-add-cus">新增客户</button>' +
        '<button type="button" class="btn btn-primary" id="top-add-ord">创建订单</button>';
      topbarActions.querySelector("#top-add-cus").addEventListener("click", function () { openCustomerForm(null); });
      topbarActions.querySelector("#top-add-ord").addEventListener("click", function () { openOrderForm(null); });
    }

    var sum = computeSummary(state.data);
    var content = document.getElementById("content");
    if (state.view === "dashboard") content.innerHTML = renderDashboard(sum);
    else if (state.view === "customers") content.innerHTML = renderCustomers();
    else if (state.view === "orders") content.innerHTML = renderOrders();
    else if (state.view === "payments") content.innerHTML = renderPayments(sum);
    else content.innerHTML = renderStats(sum);

    bindViewEvents(content);
    updateStorageNotice();
  }

  function bindViewEvents(root) {
    var emptyAddCus = root.querySelector("#empty-add-cus");
    if (emptyAddCus) emptyAddCus.addEventListener("click", function () { openCustomerForm(null); });
    var emptyAddOrd = root.querySelector("#empty-add-ord");
    if (emptyAddOrd) emptyAddOrd.addEventListener("click", function () { openOrderForm(null); });
    var emptySeed = root.querySelector("#empty-seed");
    if (emptySeed) emptySeed.addEventListener("click", handleSeed);
    var dashGo = root.querySelector("#dash-go-orders");
    if (dashGo) dashGo.addEventListener("click", function () { state.view = "orders"; render(); });

    var cusSearch = root.querySelector("#cus-search");
    if (cusSearch) cusSearch.addEventListener("input", function () { state.customerQuery = cusSearch.value; render(); var el = document.getElementById("cus-search"); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } });
    var ordSearch = root.querySelector("#ord-search");
    if (ordSearch) ordSearch.addEventListener("input", function () { state.orderQuery = ordSearch.value; render(); var el = document.getElementById("ord-search"); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } });
    var ordStatus = root.querySelector("#ord-status-filter");
    if (ordStatus) ordStatus.addEventListener("change", function () { state.orderStatusFilter = ordStatus.value; render(); });
    var ordPay = root.querySelector("#ord-pay-filter");
    if (ordPay) ordPay.addEventListener("change", function () { state.orderPayFilter = ordPay.value; render(); });
    var paySearch = root.querySelector("#pay-search");
    if (paySearch) paySearch.addEventListener("input", function () { state.paymentQuery = paySearch.value; render(); var el = document.getElementById("pay-search"); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } });

    root.querySelectorAll("[data-view-cus]").forEach(function (b) { b.addEventListener("click", function () { openCustomerDetail(b.getAttribute("data-view-cus")); }); });
    root.querySelectorAll("[data-edit-cus]").forEach(function (b) { b.addEventListener("click", function () { openCustomerForm(findCustomer(b.getAttribute("data-edit-cus"))); }); });
    root.querySelectorAll("[data-del-cus]").forEach(function (b) {
      b.addEventListener("click", function () {
        var cid = b.getAttribute("data-del-cus");
        var c = findCustomer(cid);
        if (!c) return;
        var relOrders = state.data.orders.filter(function (o) { return o.customerId === cid; });
        var msg = relOrders.length > 0
          ? "客户「" + c.name + "」名下还有 " + relOrders.length + " 笔订单。删除后关联订单与收款记录也会一并清除，确定继续吗？"
          : "确定要删除客户「" + c.name + "」吗？";
        openConfirm("删除客户", msg, "确认删除", function () {
          var oidSet = {};
          relOrders.forEach(function (o) { oidSet[o.id] = true; });
          state.data.customers = state.data.customers.filter(function (x) { return x.id !== cid; });
          state.data.orders = state.data.orders.filter(function (o) { return o.customerId !== cid; });
          state.data.payments = state.data.payments.filter(function (p) { return !oidSet[p.orderId]; });
          saveData();
          toast("已删除客户「" + c.name + "」");
          render();
        });
      });
    });

    root.querySelectorAll("[data-view-order]").forEach(function (b) { b.addEventListener("click", function () { openOrderDetail(b.getAttribute("data-view-order")); }); });
    root.querySelectorAll("[data-edit-order]").forEach(function (b) { b.addEventListener("click", function () { openOrderForm(findOrder(b.getAttribute("data-edit-order"))); }); });
    root.querySelectorAll("[data-pay-order]").forEach(function (b) { b.addEventListener("click", function () { openPaymentForm(b.getAttribute("data-pay-order")); }); });
    root.querySelectorAll("[data-del-order]").forEach(function (b) {
      b.addEventListener("click", function () {
        var oid = b.getAttribute("data-del-order");
        var o = findOrder(oid);
        if (!o) return;
        var relPays = state.data.payments.filter(function (p) { return p.orderId === oid; });
        var msg = relPays.length > 0
          ? "订单「" + o.title + "」包含 " + relPays.length + " 笔收款记录，删除后相关收款也会清除。确定删除吗？"
          : "确定删除订单「" + o.title + "」吗？";
        openConfirm("删除订单", msg, "确认删除", function () {
          state.data.orders = state.data.orders.filter(function (x) { return x.id !== oid; });
          state.data.payments = state.data.payments.filter(function (p) { return p.orderId !== oid; });
          saveData();
          toast("已删除订单「" + o.title + "」");
          render();
        });
      });
    });

    root.querySelectorAll("[data-del-pay]").forEach(function (b) {
      b.addEventListener("click", function () {
        var pid = b.getAttribute("data-del-pay");
        openConfirm("删除收款记录", "确定删除这笔收款记录吗？删除后未收款和本月实际收款将自动重算。", "确认删除", function () {
          state.data.payments = state.data.payments.filter(function (p) { return p.id !== pid; });
          saveData();
          toast("已删除收款记录");
          render();
        });
      });
    });
  }

  function handleSeed() {
    if (state.data.customers.length > 0 || state.data.orders.length > 0) {
      openConfirm("导入示例数据", "当前已有经营记录，导入示例会替换为演示数据，确定继续吗？", "确认替换", function () {
        state.data = buildSampleData();
        saveData();
        toast("已导入示例数据，你可以自由修改或清空");
        render();
      });
      return;
    }
    state.data = buildSampleData();
    saveData();
    toast("已导入示例数据，你可以自由修改或清空");
    render();
  }

  function handleExport() {
    try {
      var json = JSON.stringify(state.data, null, 2);
      var blob = new Blob([json], { type: "application/json" });
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url;
      a.download = "studio-manager-backup-" + todayStr() + ".json";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
      toast("已导出 JSON 备份文件");
    } catch (_err) {
      toast("当前环境限制文件下载，请在新窗口打开后再导出", true);
    }
  }

  // ===== 全局绑定 =====
  document.querySelectorAll("[data-view]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      state.view = btn.getAttribute("data-view");
      render();
    });
  });
  document.getElementById("btn-seed").addEventListener("click", handleSeed);
  document.getElementById("btn-export").addEventListener("click", handleExport);
  document.getElementById("btn-clear-all").addEventListener("click", function () {
    openConfirm("清空全部数据", "将清空所有客户、订单和收款记录，操作无法撤销。确定清空吗？", "确认清空", function () {
      state.data = emptyData();
      saveData();
      toast("已清空全部数据");
      render();
    });
  });
  document.getElementById("modal-close").addEventListener("click", closeModal);
  document.getElementById("modal-root").addEventListener("click", function (e) {
    if (e.target === e.currentTarget) closeModal();
  });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") closeModal();
  });

  // 暴露纯计算挂钩供自动化单测验证
  if (typeof window !== "undefined") {
    window.__STUDIO_CALC__ = {
      toCents: toCents,
      fmtMoney: fmtMoney,
      calcOrderFinance: calcOrderFinance,
      computeSummary: computeSummary,
      validatePayment: validatePayment
    };
  }

  render();
})();
`;
}

export function buildStudioManagerDemo(
  title = "工作室经营管理系统（Studio Manager）",
): GeneratedDemo {
  const safeTitle = title.trim() || "工作室经营管理系统（Studio Manager）";
  const meta = JSON.stringify(
    { title: safeTitle, kind: "studio-manager-prototype" },
    null,
    2,
  );
  const assets: DemoAsset[] = [
    { path: DEMO_ENTRY, content: renderHtml(safeTitle) },
    { path: "styles.css", content: renderCss() },
    { path: "app.js", content: renderStudioManagerAppJs() },
    { path: "meta.json", content: meta },
  ];
  const totalBytes = assets.reduce(
    (sum, a) => sum + Buffer.byteLength(a.content, "utf8"),
    0,
  );
  return { entry: DEMO_ENTRY, assets, totalBytes };
}
