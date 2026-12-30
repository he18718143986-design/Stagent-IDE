import { DEMO_ENTRY, type DemoAsset, type GeneratedDemo } from "./types";

/**
 * 小型商家商品库存与销售管理（小店经营管家）静态交互原型生成器。
 *
 * 严格遵守 Stagent Demo 安全约束：
 * - 纯静态 HTML / CSS / JS，无外网请求、无 CDN、无字体外链（兼容 CSP connect-src 'none'）；
 * - 零内联 style= 属性（兼容 CSP style-src 'self'，统计条形图全部使用 SVG）；
 * - 零 window.alert / confirm / prompt，全部使用页面内模态框与校验提示；
 * - 所有金额使用整数「分」运算，避免浮点误差；
 * - 严格拦截零库存、超卖、非法数量与重复提交；删除销售记录自动回滚库存；
 * - 所有用户文本经 escapeHtml 转义后渲染；
 * - localStorage 使用 try/catch 降级至内存模式。
 */

const SMALL_SHOP_INTENT_RE =
  /小店|零售|便利店|杂货|商铺|门店|库存|补货|进货|缺货|售罄|卖出去|卖货|商品.{0,8}(库存|价格|销售|进货)|收银|毛利|热销/i;

export function isSmallShopIntent(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  if (SMALL_SHOP_INTENT_RE.test(t)) return true;
  return /商品|货品/.test(t) && /库存|销量|卖出|进货|补货/.test(t);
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
        <div class="brand-mark" aria-hidden="true">店</div>
        <div>
          <div class="brand-name">小店经营管家</div>
          <div class="brand-sub">${escapeHtml(title)}</div>
        </div>
      </div>
      <nav class="nav" role="navigation" aria-label="功能菜单">
        <button type="button" class="nav-btn is-active" data-view="dashboard">工作台</button>
        <button type="button" class="nav-btn" data-view="products">商品与库存</button>
        <button type="button" class="nav-btn" data-view="sales">销售记账</button>
        <button type="button" class="nav-btn" data-view="restock">进货补货</button>
        <button type="button" class="nav-btn" data-view="stats">经营统计</button>
      </nav>
      <div class="sidebar-foot">
        <button type="button" class="btn btn-subtle btn-block" id="btn-seed">导入示例商品</button>
        <button type="button" class="btn btn-subtle btn-block" id="btn-export">导出备份</button>
        <button type="button" class="btn btn-ghost-danger btn-block" id="btn-clear-all">清空数据</button>
      </div>
    </aside>

    <div class="main-wrap">
      <header class="topbar">
        <div>
          <h1 id="page-title">工作台</h1>
          <p id="page-subtitle" class="subtitle">卖了多少、剩多少货、该补哪些货，一目了然</p>
        </div>
        <div class="topbar-actions" id="topbar-actions"></div>
      </header>

      <div id="storage-notice" class="notice" hidden></div>

      <main id="content" class="content" tabindex="-1"></main>
    </div>
  </div>

  <nav class="mobile-nav" aria-label="底部导航">
    <button type="button" class="mnav-btn is-active" data-view="dashboard">总览</button>
    <button type="button" class="mnav-btn" data-view="products">商品</button>
    <button type="button" class="mnav-btn" data-view="sales">记账</button>
    <button type="button" class="mnav-btn" data-view="restock">补货</button>
    <button type="button" class="mnav-btn" data-view="stats">统计</button>
  </nav>

  <div id="modal-backdrop" class="modal-backdrop" hidden>
    <div id="modal-card" class="modal-card" role="dialog" aria-modal="true" aria-labelledby="modal-title">
      <div class="modal-head">
        <h2 id="modal-title">弹窗</h2>
        <button type="button" class="icon-close" id="modal-close" aria-label="关闭">&times;</button>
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

function renderStyles(): string {
  return `:root {
  color-scheme: light;
  --bg: #f5f3ee;
  --surface: #ffffff;
  --surface-soft: #faf8f4;
  --ink: #1e2227;
  --ink-muted: #5d6470;
  --line: #e3ddd2;
  --accent: #b55427;
  --accent-hover: #97431d;
  --accent-soft: #fcefE6;
  --ok: #1f6f4a;
  --ok-soft: #e6f5ed;
  --warn: #a65c00;
  --warn-soft: #fff2dc;
  --danger: #b42318;
  --danger-soft: #feeceb;
  --radius: 12px;
  --shadow: 0 1px 2px rgba(20, 24, 31, 0.04), 0 6px 18px rgba(20, 24, 31, 0.04);
}

* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; overflow-x: hidden; }
body {
  font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Segoe UI", sans-serif;
  background: var(--bg);
  color: var(--ink);
  font-size: 14px;
  line-height: 1.5;
}

.app-shell {
  display: grid;
  grid-template-columns: 224px minmax(0, 1fr);
  min-height: 100vh;
}

.sidebar {
  background: var(--surface);
  border-right: 1px solid var(--line);
  padding: 20px 14px;
  display: flex;
  flex-direction: column;
  gap: 20px;
}
.brand { display: flex; align-items: center; gap: 10px; padding: 0 4px; }
.brand-mark {
  width: 34px; height: 34px; border-radius: 10px;
  background: var(--accent); color: #fff;
  display: grid; place-items: center;
  font-weight: 700; font-size: 16px;
}
.brand-name { font-weight: 700; font-size: 15px; line-height: 1.2; }
.brand-sub { font-size: 12px; color: var(--ink-muted); max-width: 148px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.nav { display: flex; flex-direction: column; gap: 4px; }
.nav-btn {
  appearance: none; border: 0; background: transparent; color: var(--ink-muted);
  text-align: left; padding: 10px 12px; border-radius: 9px;
  font: inherit; font-weight: 500; cursor: pointer;
}
.nav-btn:hover { background: var(--surface-soft); color: var(--ink); }
.nav-btn.is-active { background: var(--accent-soft); color: var(--accent); font-weight: 600; }

.sidebar-foot { margin-top: auto; display: flex; flex-direction: column; gap: 8px; padding-top: 12px; border-top: 1px solid var(--line); }

.main-wrap { display: flex; flex-direction: column; min-width: 0; }
.topbar {
  padding: 22px 28px 14px;
  display: flex; align-items: flex-start; justify-content: space-between; gap: 16px;
  flex-wrap: wrap;
}
.topbar h1 { margin: 0; font-size: 22px; font-weight: 700; letter-spacing: -0.01em; }
.subtitle { margin: 4px 0 0; font-size: 13px; color: var(--ink-muted); }
.topbar-actions { display: flex; gap: 8px; flex-wrap: wrap; }

.notice {
  margin: 0 28px 12px;
  padding: 10px 14px;
  background: var(--warn-soft);
  color: var(--warn);
  border: 1px solid #f4d3a1;
  border-radius: 10px;
  font-size: 13px;
}

.content { padding: 0 28px 40px; display: grid; gap: 18px; min-width: 0; }

.kpi-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 14px;
}
.kpi-card {
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--radius);
  padding: 16px 18px;
  box-shadow: var(--shadow);
}
.kpi-card.is-warn { border-color: #f0d09c; background: #fffcf5; }
.kpi-card.is-ok { border-color: #bddfc9; background: #f8fcf9; }
.kpi-label { font-size: 12px; color: var(--ink-muted); font-weight: 500; }
.kpi-value { font-size: 26px; font-weight: 700; margin-top: 6px; font-variant-numeric: tabular-nums; }
.kpi-card.is-warn .kpi-value { color: var(--warn); }
.kpi-card.is-ok .kpi-value { color: var(--ok); }
.kpi-hint { font-size: 12px; color: var(--ink-muted); margin-top: 4px; }

.panel-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr);
  gap: 16px;
}

.card {
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--radius);
  padding: 18px;
  box-shadow: var(--shadow);
  min-width: 0;
}
.card-head {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  margin-bottom: 14px; flex-wrap: wrap;
}
.card-title { margin: 0; font-size: 15px; font-weight: 600; }

.toolbar { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; margin-bottom: 14px; }
.toolbar .input { flex: 1 1 200px; min-width: 0; }
.toolbar .select { flex: 0 0 auto; min-width: 120px; }

.input, .select, .textarea {
  font: inherit; font-size: 14px; color: var(--ink);
  background: var(--surface);
  border: 1px solid #d1cac0;
  border-radius: 8px;
  padding: 8px 11px;
  width: 100%;
}
.input:focus, .select:focus, .textarea:focus {
  outline: 2px solid var(--accent-soft);
  border-color: var(--accent);
}
.textarea { resize: vertical; min-height: 64px; }

.btn {
  appearance: none; border: 1px solid transparent; border-radius: 8px;
  font: inherit; font-size: 13px; font-weight: 600;
  padding: 8px 14px; cursor: pointer; white-space: nowrap;
}
.btn-primary { background: var(--accent); color: #fff; }
.btn-primary:hover { background: var(--accent-hover); }
.btn-ok { background: var(--ok); color: #fff; }
.btn-subtle { background: var(--surface-soft); color: var(--ink); border-color: var(--line); }
.btn-subtle:hover { background: #efece5; }
.btn-sm { padding: 5px 10px; font-size: 12px; }
.btn-danger { background: var(--danger); color: #fff; }
.btn-ghost-danger { background: transparent; color: var(--danger); border-color: #f3c4c0; }
.btn-ghost-danger:hover { background: var(--danger-soft); }
.btn-block { width: 100%; text-align: center; }

.badge {
  display: inline-flex; align-items: center;
  padding: 2px 8px; border-radius: 999px;
  font-size: 11px; font-weight: 600; white-space: nowrap;
}
.badge-ok { background: var(--ok-soft); color: var(--ok); }
.badge-warn { background: var(--warn-soft); color: var(--warn); }
.badge-danger { background: var(--danger-soft); color: var(--danger); }
.badge-cat { background: #f0ede7; color: #434a54; }

.table-wrap { width: 100%; overflow-x: auto; -webkit-overflow-scrolling: touch; }
table { width: 100%; border-collapse: collapse; font-size: 13px; }
th, td { padding: 10px 10px; text-align: left; border-bottom: 1px solid var(--line); vertical-align: middle; }
th { font-size: 12px; font-weight: 600; color: var(--ink-muted); background: var(--surface-soft); white-space: nowrap; }
tr:last-child td { border-bottom: 0; }
.num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.cell-nowrap { white-space: nowrap; }

.alert-list { display: grid; gap: 10px; }
.alert-item {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  padding: 11px 14px; border-radius: 10px;
  background: var(--warn-soft); border: 1px solid #f0d09c;
}
.alert-item.is-empty { background: var(--danger-soft); border-color: #f3c4c0; }
.alert-info { min-width: 0; }
.alert-name { font-weight: 600; }
.alert-sub { font-size: 12px; color: var(--ink-muted); margin-top: 2px; }

.empty {
  text-align: center; padding: 30px 16px; color: var(--ink-muted);
  background: var(--surface-soft); border: 1px dashed #d7d0c4; border-radius: 10px;
}
.empty p { margin: 0 0 12px; }

.form-grid { display: grid; gap: 12px; }
.form-row { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.field { display: grid; gap: 5px; font-size: 13px; }
.field label { font-weight: 600; color: #363d47; }
.calc-hint {
  padding: 9px 12px; border-radius: 8px;
  background: var(--surface-soft); border: 1px solid var(--line);
  font-size: 13px; color: var(--ink);
}
.form-error {
  padding: 9px 12px; border-radius: 8px;
  background: var(--danger-soft); color: var(--danger);
  font-size: 13px; font-weight: 500;
}
.modal-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 6px; }

.chart-box { width: 100%; overflow-x: auto; }
.svg-chart { width: 100%; height: auto; display: block; }
.svg-bar { fill: #b55427; }
.svg-bar-bg { fill: #efe9de; }
.svg-bar-top { fill: #1f6f4a; }
.svg-label { fill: #5d6470; font-size: 12px; }
.svg-val { fill: #1e2227; font-size: 12px; font-weight: 600; }

.modal-backdrop {
  position: fixed; inset: 0; background: rgba(20, 24, 31, 0.42);
  display: grid; place-items: center; padding: 16px; z-index: 40;
}
.modal-backdrop[hidden] { display: none; }
.modal-card {
  width: min(520px, 100%); max-height: 90vh; overflow-y: auto;
  background: var(--surface); border-radius: 14px;
  border: 1px solid var(--line);
  box-shadow: 0 18px 48px rgba(15, 20, 28, 0.2);
}
.modal-head {
  padding: 16px 20px; border-bottom: 1px solid var(--line);
  display: flex; align-items: center; justify-content: space-between;
}
.modal-head h2 { margin: 0; font-size: 16px; }
.icon-close {
  border: 0; background: transparent; font-size: 22px; line-height: 1;
  color: var(--ink-muted); cursor: pointer; padding: 2px 6px;
}
.modal-body { padding: 18px 20px; }

.toast {
  position: fixed; bottom: 24px; left: 50%; transform: translateX(-50%);
  background: #1e2227; color: #fff; padding: 10px 16px;
  border-radius: 10px; font-size: 13px; z-index: 60;
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.2);
  max-width: calc(100vw - 32px);
}
.toast[hidden] { display: none; }

.mobile-nav { display: none; }

@media (max-width: 960px) {
  .kpi-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .panel-grid { grid-template-columns: minmax(0, 1fr); }
}

@media (max-width: 880px) {
  .app-shell { grid-template-columns: minmax(0, 1fr); padding-bottom: 70px; }
  .sidebar { display: none; }
  .topbar { padding: 16px 16px 10px; }
  .notice { margin: 0 16px 10px; }
  .content { padding: 0 16px 24px; }
  .form-row { grid-template-columns: minmax(0, 1fr); }
  .table-wrap table { min-width: 560px; }
  .mobile-nav {
    position: fixed; left: 0; right: 0; bottom: 0; z-index: 30;
    background: var(--surface); border-top: 1px solid var(--line);
    display: grid; grid-template-columns: repeat(5, minmax(0, 1fr));
    padding: 6px 2px;
  }
  .mnav-btn {
    border: 0; background: transparent; padding: 8px 2px;
    font: inherit; font-size: 12px; color: var(--ink-muted); font-weight: 500;
    cursor: pointer; border-radius: 8px;
  }
  .mnav-btn.is-active { color: var(--accent); background: var(--accent-soft); font-weight: 700; }
  .toast { bottom: 78px; }
}
`;
}

function renderAppJs(): string {
  return `(function () {
  "use strict";

  var STORAGE_KEY = "stagent_small_shop_v1";
  var memoryFallback = null;
  var storageMode = "local";

  function todayStr() {
    var d = new Date();
    return (
      d.getFullYear() +
      "-" +
      String(d.getMonth() + 1).padStart(2, "0") +
      "-" +
      String(d.getDate()).padStart(2, "0")
    );
  }

  function monthKey(dateStr) {
    return String(dateStr || "").slice(0, 7);
  }

  function recentMonths(count, refDate) {
    var d = refDate ? new Date(refDate + "T00:00:00") : new Date();
    var out = [];
    for (var i = count - 1; i >= 0; i--) {
      var m = new Date(d.getFullYear(), d.getMonth() - i, 1);
      out.push(m.getFullYear() + "-" + String(m.getMonth() + 1).padStart(2, "0"));
    }
    return out;
  }

  function parseYuanToCents(raw) {
    var s = String(raw == null ? "" : raw).trim();
    if (!s) return NaN;
    if (!/^\\d+(\\.\\d{1,2})?$/.test(s)) return NaN;
    var num = Number(s);
    if (!isFinite(num) || num < 0) return NaN;
    return Math.round(num * 100);
  }

  function fmtCents(cents) {
    var val = Number(cents || 0) / 100;
    return "¥" + val.toFixed(2);
  }

  function getLowStockProducts(products) {
    return (Array.isArray(products) ? products : []).filter(function (p) {
      return Number(p.stock || 0) <= Number(p.lowStockThreshold || 0);
    });
  }

  function validateSale(product, qty, unitPriceCents, existingSales, submitKey) {
    if (!product) return { ok: false, error: "请选择有效的商品。" };
    if (!Number.isInteger(qty) || qty <= 0) {
      return { ok: false, error: "销售数量必须是大于 0 的整数。" };
    }
    if (!Number.isInteger(unitPriceCents) || unitPriceCents <= 0) {
      return { ok: false, error: "销售单价必须大于 0。" };
    }
    if (Number(product.stock || 0) <= 0) {
      return { ok: false, error: "「" + product.name + "」已售罄，请先补货再销售。" };
    }
    if (qty > Number(product.stock || 0)) {
      return {
        ok: false,
        error: "库存不足！当前仅剩 " + product.stock + product.unit + "，不能卖出 " + qty + product.unit + "。",
      };
    }
    if (submitKey && Array.isArray(existingSales)) {
      var dup = existingSales.some(function (s) { return s.submitKey === submitKey; });
      if (dup) return { ok: false, error: "请勿重复提交同一笔销售记录。" };
    }
    return {
      ok: true,
      totalCents: qty * unitPriceCents,
      costTotalCents: qty * Number(product.costPriceCents || 0),
    };
  }

  function recordSaleOnState(st, input) {
    var product = st.products.find(function (p) { return p.id === input.productId; });
    var check = validateSale(product, input.qty, input.unitPriceCents, st.sales, input.submitKey);
    if (!check.ok) return { ok: false, error: check.error, state: st };

    var sale = {
      id: input.id || "sale-" + Date.now().toString(36),
      productId: product.id,
      productName: product.name,
      unit: product.unit,
      qty: input.qty,
      unitPriceCents: input.unitPriceCents,
      totalCents: check.totalCents,
      costTotalCents: check.costTotalCents,
      hasCost: Number(product.costPriceCents || 0) > 0,
      paymentMethod: input.paymentMethod || "微信",
      saleDate: input.saleDate || todayStr(),
      note: input.note || "",
      submitKey: input.submitKey || "",
      createdAt: new Date().toISOString(),
    };
    var nextProducts = st.products.map(function (p) {
      return p.id === product.id ? Object.assign({}, p, { stock: Number(p.stock) - input.qty }) : p;
    });
    return {
      ok: true,
      sale: sale,
      state: Object.assign({}, st, {
        products: nextProducts,
        sales: [sale].concat(st.sales),
      }),
    };
  }

  function rollbackSaleOnState(st, saleId) {
    var target = st.sales.find(function (s) { return s.id === saleId; });
    if (!target) return { ok: false, state: st };
    var nextProducts = st.products.map(function (p) {
      return p.id === target.productId
        ? Object.assign({}, p, { stock: Number(p.stock || 0) + Number(target.qty || 0) })
        : p;
    });
    return {
      ok: true,
      restoredQty: target.qty,
      state: Object.assign({}, st, {
        products: nextProducts,
        sales: st.sales.filter(function (s) { return s.id !== saleId; }),
      }),
    };
  }

  function recordRestockOnState(st, input) {
    var product = st.products.find(function (p) { return p.id === input.productId; });
    if (!product) return { ok: false, error: "请选择有效的商品。", state: st };
    if (!Number.isInteger(input.qty) || input.qty <= 0) {
      return { ok: false, error: "进货数量必须是大于 0 的整数。", state: st };
    }
    var unitCost = Number.isInteger(input.unitCostCents) && input.unitCostCents >= 0
      ? input.unitCostCents
      : Number(product.costPriceCents || 0);
    var entry = {
      id: input.id || "rs-" + Date.now().toString(36),
      productId: product.id,
      productName: product.name,
      unit: product.unit,
      qty: input.qty,
      unitCostCents: unitCost,
      totalCostCents: unitCost * input.qty,
      restockDate: input.restockDate || todayStr(),
      note: input.note || "",
      createdAt: new Date().toISOString(),
    };
    var nextProducts = st.products.map(function (p) {
      if (p.id !== product.id) return p;
      return Object.assign({}, p, {
        stock: Number(p.stock || 0) + input.qty,
        costPriceCents: unitCost > 0 ? unitCost : p.costPriceCents,
      });
    });
    return {
      ok: true,
      entry: entry,
      state: Object.assign({}, st, {
        products: nextProducts,
        restocks: [entry].concat(st.restocks),
      }),
    };
  }

  function computeSummary(st, refToday) {
    var today = refToday || todayStr();
    var curMonth = monthKey(today);
    var todayRevenueCents = 0;
    var todaySalesCount = 0;
    var monthRevenueCents = 0;
    var monthProfitCents = 0;
    var monthCostTrackedRevenueCents = 0;
    var totalStockValueCents = 0;

    for (var i = 0; i < st.sales.length; i++) {
      var s = st.sales[i];
      if (s.saleDate === today) {
        todayRevenueCents += Number(s.totalCents || 0);
        todaySalesCount++;
      }
      if (monthKey(s.saleDate) === curMonth) {
        monthRevenueCents += Number(s.totalCents || 0);
        if (s.hasCost) {
          monthCostTrackedRevenueCents += Number(s.totalCents || 0);
          monthProfitCents += Number(s.totalCents || 0) - Number(s.costTotalCents || 0);
        }
      }
    }

    for (var j = 0; j < st.products.length; j++) {
      var p = st.products[j];
      var unitVal = Number(p.costPriceCents || 0) > 0 ? Number(p.costPriceCents) : Number(p.sellPriceCents || 0);
      totalStockValueCents += unitVal * Number(p.stock || 0);
    }

    var lowStock = getLowStockProducts(st.products);
    var outOfStockCount = lowStock.filter(function (p) { return Number(p.stock || 0) === 0; }).length;

    return {
      productCount: st.products.length,
      lowStockCount: lowStock.length,
      outOfStockCount: outOfStockCount,
      todayRevenueCents: todayRevenueCents,
      todaySalesCount: todaySalesCount,
      monthRevenueCents: monthRevenueCents,
      monthProfitCents: monthProfitCents,
      hasProfitData: monthCostTrackedRevenueCents > 0,
      totalStockValueCents: totalStockValueCents,
    };
  }

  function computeTopProducts(sales, limit) {
    var map = {};
    for (var i = 0; i < sales.length; i++) {
      var s = sales[i];
      if (!map[s.productId]) {
        map[s.productId] = { productId: s.productId, name: s.productName, qty: 0, revenueCents: 0, unit: s.unit || "件" };
      }
      map[s.productId].qty += Number(s.qty || 0);
      map[s.productId].revenueCents += Number(s.totalCents || 0);
    }
    return Object.keys(map)
      .map(function (k) { return map[k]; })
      .sort(function (a, b) { return b.revenueCents - a.revenueCents; })
      .slice(0, limit || 6);
  }

  function computeMonthlyTrend(sales, refToday) {
    var months = recentMonths(6, refToday);
    var map = {};
    months.forEach(function (m) { map[m] = 0; });
    for (var i = 0; i < sales.length; i++) {
      var m = monthKey(sales[i].saleDate);
      if (Object.prototype.hasOwnProperty.call(map, m)) {
        map[m] += Number(sales[i].totalCents || 0);
      }
    }
    return months.map(function (m) { return { month: m, revenueCents: map[m] }; });
  }

  if (typeof window !== "undefined") {
    window.__SHOP_CALC__ = {
      parseYuanToCents: parseYuanToCents,
      validateSale: validateSale,
      recordSaleOnState: recordSaleOnState,
      rollbackSaleOnState: rollbackSaleOnState,
      recordRestockOnState: recordRestockOnState,
      getLowStockProducts: getLowStockProducts,
      computeSummary: computeSummary,
      computeTopProducts: computeTopProducts,
      computeMonthlyTrend: computeMonthlyTrend,
    };
  }

  function emptyState() {
    return { products: [], sales: [], restocks: [] };
  }

  function loadState() {
    try {
      var raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return emptyState();
      var parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.products)) return emptyState();
      return {
        products: parsed.products,
        sales: Array.isArray(parsed.sales) ? parsed.sales : [],
        restocks: Array.isArray(parsed.restocks) ? parsed.restocks : [],
      };
    } catch (_err) {
      storageMode = "memory";
      return memoryFallback || emptyState();
    }
  }

  function saveState() {
    if (storageMode === "memory") {
      memoryFallback = JSON.parse(JSON.stringify(state));
      return;
    }
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (_err) {
      storageMode = "memory";
      memoryFallback = JSON.parse(JSON.stringify(state));
      updateStorageNotice();
    }
  }

  var state = loadState();
  var currentView = "dashboard";
  var productFilter = { query: "", stockStatus: "all" };
  var toastTimer = null;

  function uid(prefix) {
    return prefix + "-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 7);
  }

  function esc(val) {
    return String(val == null ? "" : val)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function showToast(msg) {
    var el = document.getElementById("toast");
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.hidden = true; }, 2600);
  }

  function updateStorageNotice() {
    var el = document.getElementById("storage-notice");
    if (!el) return;
    if (storageMode === "memory") {
      el.hidden = false;
      el.textContent = "当前在沙箱预览模式运行，刷新后数据会清空；可点左下角「导出备份」保存记录。";
    } else {
      el.hidden = true;
    }
  }

  function openModal(title, bodyHtml, onReady) {
    var backdrop = document.getElementById("modal-backdrop");
    document.getElementById("modal-title").textContent = title;
    var bodyEl = document.getElementById("modal-body");
    bodyEl.innerHTML = bodyHtml;
    backdrop.hidden = false;
    if (typeof onReady === "function") onReady(bodyEl);
  }

  function closeModal() {
    document.getElementById("modal-backdrop").hidden = true;
  }

  function openConfirm(title, message, confirmText, onConfirm) {
    openModal(
      title,
      '<p>' + esc(message) + '</p>' +
        '<div class="modal-actions">' +
        '<button type="button" class="btn btn-subtle" id="cf-cancel">取消</button>' +
        '<button type="button" class="btn btn-danger" id="cf-ok">' + esc(confirmText || "确定") + '</button>' +
        '</div>',
      function (body) {
        body.querySelector("#cf-cancel").addEventListener("click", closeModal);
        body.querySelector("#cf-ok").addEventListener("click", function () {
          closeModal();
          onConfirm();
        });
      }
    );
  }

  function stockBadge(p) {
    if (Number(p.stock) <= 0) return '<span class="badge badge-danger">已售罄</span>';
    if (Number(p.stock) <= Number(p.lowStockThreshold)) return '<span class="badge badge-warn">低库存</span>';
    return '<span class="badge badge-ok">充足</span>';
  }

  function openProductModal(existing) {
    var isEdit = Boolean(existing);
    var p = existing || {
      name: "",
      category: "日用",
      unit: "件",
      sellPriceCents: 0,
      costPriceCents: 0,
      stock: 0,
      lowStockThreshold: 5,
    };
    var bodyHtml =
      '<form id="prod-form" class="form-grid" novalidate>' +
      '<div class="field"><label for="p-name">商品名称 *</label>' +
      '<input id="p-name" class="input" type="text" maxlength="60" placeholder="例如：矿泉水 550ml" value="' + esc(p.name) + '" /></div>' +
      '<div class="form-row">' +
      '<div class="field"><label for="p-cat">分类</label><input id="p-cat" class="input" type="text" maxlength="20" value="' + esc(p.category || "日用") + '" /></div>' +
      '<div class="field"><label for="p-unit">单位</label><input id="p-unit" class="input" type="text" maxlength="8" placeholder="瓶/件/包/斤" value="' + esc(p.unit || "件") + '" /></div>' +
      '</div>' +
      '<div class="form-row">' +
      '<div class="field"><label for="p-sell">零售单价（元）*</label><input id="p-sell" class="input" type="number" step="0.01" min="0.01" value="' + (p.sellPriceCents > 0 ? (p.sellPriceCents / 100).toFixed(2) : "") + '" /></div>' +
      '<div class="field"><label for="p-cost">进货成本（元，选填）</label><input id="p-cost" class="input" type="number" step="0.01" min="0" value="' + (p.costPriceCents > 0 ? (p.costPriceCents / 100).toFixed(2) : "") + '" /></div>' +
      '</div>' +
      '<div class="form-row">' +
      '<div class="field"><label for="p-stock">当前库存 *</label><input id="p-stock" class="input" type="number" step="1" min="0" value="' + esc(p.stock) + '" /></div>' +
      '<div class="field"><label for="p-low">低于多少提醒补货</label><input id="p-low" class="input" type="number" step="1" min="0" value="' + esc(p.lowStockThreshold) + '" /></div>' +
      '</div>' +
      '<div id="p-err" class="form-error" hidden></div>' +
      '<div class="modal-actions">' +
      '<button type="button" class="btn btn-subtle" id="p-cancel">取消</button>' +
      '<button type="submit" class="btn btn-primary">' + (isEdit ? "保存修改" : "添加商品") + '</button>' +
      '</div></form>';

    openModal(isEdit ? "编辑商品" : "新增商品", bodyHtml, function (body) {
      var errEl = body.querySelector("#p-err");
      body.querySelector("#p-cancel").addEventListener("click", closeModal);
      body.querySelector("#prod-form").addEventListener("submit", function (e) {
        e.preventDefault();
        var name = body.querySelector("#p-name").value.trim();
        var sellCents = parseYuanToCents(body.querySelector("#p-sell").value);
        var costRaw = body.querySelector("#p-cost").value.trim();
        var costCents = costRaw === "" ? 0 : parseYuanToCents(costRaw);
        var stock = Number(body.querySelector("#p-stock").value);
        var low = Number(body.querySelector("#p-low").value);
        if (!name) { errEl.textContent = "请填写商品名称。"; errEl.hidden = false; return; }
        if (isNaN(sellCents) || sellCents <= 0) { errEl.textContent = "请填写大于 0 的零售单价（最多两位小数）。"; errEl.hidden = false; return; }
        if (isNaN(costCents) || costCents < 0) { errEl.textContent = "进货成本格式不正确。"; errEl.hidden = false; return; }
        if (!Number.isInteger(stock) || stock < 0) { errEl.textContent = "当前库存必须是大于或等于 0 的整数。"; errEl.hidden = false; return; }
        if (!Number.isInteger(low) || low < 0) { errEl.textContent = "补货提醒值必须是大于或等于 0 的整数。"; errEl.hidden = false; return; }

        var payload = {
          name: name,
          category: body.querySelector("#p-cat").value.trim() || "日用",
          unit: body.querySelector("#p-unit").value.trim() || "件",
          sellPriceCents: sellCents,
          costPriceCents: costCents,
          stock: stock,
          lowStockThreshold: low,
        };
        if (isEdit) {
          state.products = state.products.map(function (item) {
            return item.id === existing.id ? Object.assign({}, item, payload) : item;
          });
          showToast("商品已更新");
        } else {
          state.products.unshift(Object.assign({ id: uid("prod") }, payload));
          showToast("已新增商品");
        }
        saveState();
        closeModal();
        render();
      });
    });
  }

  function openSaleModal(preselectProductId) {
    if (state.products.length === 0) {
      openConfirm("还没有商品", "请先添加一个商品，然后再记销售账。", "去添加商品", function () {
        openProductModal(null);
      });
      return;
    }
    var submitKey = uid("sub");
    var opts = state.products.map(function (p) {
      var sel = preselectProductId === p.id ? " selected" : "";
      var label = p.name + "（库存 " + p.stock + p.unit + " · " + fmtCents(p.sellPriceCents) + "）";
      return '<option value="' + esc(p.id) + '"' + sel + '>' + esc(label) + '</option>';
    }).join("");
    var bodyHtml =
      '<form id="sale-form" class="form-grid" novalidate>' +
      '<div class="field"><label for="s-prod">选择商品 *</label><select id="s-prod" class="select">' + opts + '</select></div>' +
      '<div class="form-row">' +
      '<div class="field"><label for="s-qty">卖出数量 *</label><input id="s-qty" class="input" type="number" step="1" min="1" value="1" /></div>' +
      '<div class="field"><label for="s-price">单价（元）*</label><input id="s-price" class="input" type="number" step="0.01" min="0.01" /></div>' +
      '</div>' +
      '<div class="form-row">' +
      '<div class="field"><label for="s-pay">收款方式</label><select id="s-pay" class="select">' +
      '<option value="微信">微信</option><option value="支付宝">支付宝</option><option value="现金">现金</option><option value="银行卡">银行卡</option>' +
      '</select></div>' +
      '<div class="field"><label for="s-date">日期</label><input id="s-date" class="input" type="date" value="' + todayStr() + '" /></div>' +
      '</div>' +
      '<div id="s-preview" class="calc-hint">本单合计：¥0.00</div>' +
      '<div id="s-err" class="form-error" hidden></div>' +
      '<div class="modal-actions">' +
      '<button type="button" class="btn btn-subtle" id="s-cancel">取消</button>' +
      '<button type="submit" class="btn btn-primary" id="s-submit">确认记账并扣库存</button>' +
      '</div></form>';

    openModal("记一笔销售", bodyHtml, function (body) {
      var prodEl = body.querySelector("#s-prod");
      var qtyEl = body.querySelector("#s-qty");
      var priceEl = body.querySelector("#s-price");
      var previewEl = body.querySelector("#s-preview");
      var errEl = body.querySelector("#s-err");
      var submitBtn = body.querySelector("#s-submit");
      var submitting = false;

      function syncPrice() {
        var prod = state.products.find(function (p) { return p.id === prodEl.value; });
        if (prod) priceEl.value = (prod.sellPriceCents / 100).toFixed(2);
        updatePreview();
      }
      function updatePreview() {
        var qty = Number(qtyEl.value);
        var priceCents = parseYuanToCents(priceEl.value);
        if (Number.isInteger(qty) && qty > 0 && !isNaN(priceCents) && priceCents > 0) {
          previewEl.textContent = "本单合计：" + fmtCents(qty * priceCents);
        } else {
          previewEl.textContent = "本单合计：--";
        }
      }

      syncPrice();
      prodEl.addEventListener("change", syncPrice);
      qtyEl.addEventListener("input", updatePreview);
      priceEl.addEventListener("input", updatePreview);
      body.querySelector("#s-cancel").addEventListener("click", closeModal);

      body.querySelector("#sale-form").addEventListener("submit", function (e) {
        e.preventDefault();
        if (submitting) return;
        errEl.hidden = true;
        var qty = Number(qtyEl.value);
        var priceCents = parseYuanToCents(priceEl.value);
        if (isNaN(priceCents)) {
          errEl.textContent = "请填写正确的单价（最多两位小数）。";
          errEl.hidden = false;
          return;
        }
        var res = recordSaleOnState(state, {
          id: uid("sale"),
          productId: prodEl.value,
          qty: qty,
          unitPriceCents: priceCents,
          paymentMethod: body.querySelector("#s-pay").value,
          saleDate: body.querySelector("#s-date").value || todayStr(),
          submitKey: submitKey,
        });
        if (!res.ok) {
          errEl.textContent = res.error;
          errEl.hidden = false;
          return;
        }
        submitting = true;
        submitBtn.disabled = true;
        state = res.state;
        saveState();
        closeModal();
        showToast("已记账 " + fmtCents(res.sale.totalCents) + "，库存已扣减 " + qty);
        render();
      });
    });
  }

  function openRestockModal(preselectProductId) {
    if (state.products.length === 0) {
      openConfirm("还没有商品", "请先添加一个商品，然后再登记进货。", "去添加商品", function () {
        openProductModal(null);
      });
      return;
    }
    var opts = state.products.map(function (p) {
      var sel = preselectProductId === p.id ? " selected" : "";
      return '<option value="' + esc(p.id) + '"' + sel + '>' + esc(p.name + "（当前 " + p.stock + p.unit + "）") + '</option>';
    }).join("");
    var bodyHtml =
      '<form id="rs-form" class="form-grid" novalidate>' +
      '<div class="field"><label for="r-prod">选择商品 *</label><select id="r-prod" class="select">' + opts + '</select></div>' +
      '<div class="form-row">' +
      '<div class="field"><label for="r-qty">进货数量 *</label><input id="r-qty" class="input" type="number" step="1" min="1" value="10" /></div>' +
      '<div class="field"><label for="r-cost">进货单价（元，选填）</label><input id="r-cost" class="input" type="number" step="0.01" min="0" /></div>' +
      '</div>' +
      '<div class="field"><label for="r-note">供应商或备注（选填）</label><input id="r-note" class="input" type="text" maxlength="80" placeholder="例如：批发市场张三" /></div>' +
      '<div id="r-err" class="form-error" hidden></div>' +
      '<div class="modal-actions">' +
      '<button type="button" class="btn btn-subtle" id="r-cancel">取消</button>' +
      '<button type="submit" class="btn btn-ok">确认进货并加库存</button>' +
      '</div></form>';

    openModal("进货补货", bodyHtml, function (body) {
      var prodEl = body.querySelector("#r-prod");
      var costEl = body.querySelector("#r-cost");
      var errEl = body.querySelector("#r-err");
      function syncCost() {
        var prod = state.products.find(function (p) { return p.id === prodEl.value; });
        costEl.value = prod && prod.costPriceCents > 0 ? (prod.costPriceCents / 100).toFixed(2) : "";
      }
      syncCost();
      prodEl.addEventListener("change", syncCost);
      body.querySelector("#r-cancel").addEventListener("click", closeModal);
      body.querySelector("#rs-form").addEventListener("submit", function (e) {
        e.preventDefault();
        var qty = Number(body.querySelector("#r-qty").value);
        var rawCost = costEl.value.trim();
        var costCents = rawCost === "" ? NaN : parseYuanToCents(rawCost);
        if (rawCost !== "" && isNaN(costCents)) {
          errEl.textContent = "进货单价格式不正确。";
          errEl.hidden = false;
          return;
        }
        var res = recordRestockOnState(state, {
          id: uid("rs"),
          productId: prodEl.value,
          qty: qty,
          unitCostCents: costCents,
          restockDate: todayStr(),
          note: body.querySelector("#r-note").value.trim(),
        });
        if (!res.ok) {
          errEl.textContent = res.error;
          errEl.hidden = false;
          return;
        }
        state = res.state;
        saveState();
        closeModal();
        showToast("已补货 " + qty + "，库存已更新");
        render();
      });
    });
  }

  function renderDashboard(content) {
    var today = todayStr();
    var sum = computeSummary(state, today);
    var lowList = getLowStockProducts(state.products);
    var recentSales = state.sales.slice(0, 6);

    var html =
      '<div class="kpi-grid">' +
      '<div class="kpi-card is-ok"><div class="kpi-label">今日营收</div><div class="kpi-value">' + fmtCents(sum.todayRevenueCents) + '</div><div class="kpi-hint">成交 ' + sum.todaySalesCount + ' 笔</div></div>' +
      '<div class="kpi-card"><div class="kpi-label">本月营收</div><div class="kpi-value">' + fmtCents(sum.monthRevenueCents) + '</div><div class="kpi-hint">' + (sum.hasProfitData ? "估算毛利 " + fmtCents(sum.monthProfitCents) : "填写成本价可看毛利") + '</div></div>' +
      '<div class="kpi-card' + (sum.lowStockCount > 0 ? " is-warn" : "") + '"><div class="kpi-label">低库存提醒</div><div class="kpi-value">' + sum.lowStockCount + '</div><div class="kpi-hint">其中已售罄 ' + sum.outOfStockCount + ' 款</div></div>' +
      '<div class="kpi-card"><div class="kpi-label">在售商品</div><div class="kpi-value">' + sum.productCount + '</div><div class="kpi-hint">库存总值约 ' + fmtCents(sum.totalStockValueCents) + '</div></div>' +
      '</div>';

    if (state.products.length === 0) {
      html +=
        '<div class="card"><div class="empty">' +
        '<p>店里还没有登记商品。可以先添加第一款商品，或导入示例数据体验完整收银与补货流程。</p>' +
        '<button type="button" class="btn btn-primary" id="empty-add-p">添加第一款商品</button> ' +
        '<button type="button" class="btn btn-subtle" id="empty-seed">导入示例商品</button>' +
        '</div></div>';
      content.innerHTML = html;
      content.querySelector("#empty-add-p").addEventListener("click", function () { openProductModal(null); });
      content.querySelector("#empty-seed").addEventListener("click", seedSampleData);
      return;
    }

    html += '<div class="panel-grid">';
    html += '<section class="card"><div class="card-head"><h2 class="card-title">待补货清单</h2><button type="button" class="btn btn-subtle btn-sm" id="go-restock">查看全部</button></div>';
    if (lowList.length === 0) {
      html += '<div class="empty"><p>所有商品库存都充足。</p></div>';
    } else {
      html += '<div class="alert-list">' + lowList.map(function (p) {
        return (
          '<div class="alert-item' + (p.stock === 0 ? " is-empty" : "") + '">' +
          '<div class="alert-info"><div class="alert-name">' + esc(p.name) + '</div>' +
          '<div class="alert-sub">剩 ' + p.stock + esc(p.unit) + ' · 提醒线 ' + p.lowStockThreshold + esc(p.unit) + '</div></div>' +
          '<button type="button" class="btn btn-ok btn-sm" data-restock="' + esc(p.id) + '">去补货</button>' +
          '</div>'
        );
      }).join("") + '</div>';
    }
    html += '</section>';

    html += '<section class="card"><div class="card-head"><h2 class="card-title">最近销售</h2><button type="button" class="btn btn-subtle btn-sm" id="go-sales">全部记录</button></div>';
    if (recentSales.length === 0) {
      html += '<div class="empty"><p>今天还没有开张记录，点右上角「记一笔销售」。</p></div>';
    } else {
      html += '<div class="table-wrap"><table><thead><tr><th>商品</th><th class="num">数量</th><th class="num">金额</th><th>方式</th></tr></thead><tbody>' +
        recentSales.map(function (s) {
          return '<tr><td>' + esc(s.productName) + '</td><td class="num">' + s.qty + esc(s.unit) + '</td><td class="num">' + fmtCents(s.totalCents) + '</td><td class="cell-nowrap">' + esc(s.paymentMethod) + '</td></tr>';
        }).join("") + '</tbody></table></div>';
    }
    html += '</section></div>';

    content.innerHTML = html;
    content.querySelector("#go-restock").addEventListener("click", function () { currentView = "restock"; render(); });
    content.querySelector("#go-sales").addEventListener("click", function () { currentView = "sales"; render(); });
    content.querySelectorAll("[data-restock]").forEach(function (btn) {
      btn.addEventListener("click", function () { openRestockModal(btn.getAttribute("data-restock")); });
    });
  }

  function renderProducts(content) {
    var q = productFilter.query.trim().toLowerCase();
    var list = state.products.filter(function (p) {
      if (productFilter.stockStatus === "low" && !(p.stock > 0 && p.stock <= p.lowStockThreshold)) return false;
      if (productFilter.stockStatus === "out" && p.stock > 0) return false;
      if (productFilter.stockStatus === "ok" && p.stock <= p.lowStockThreshold) return false;
      if (q && (p.name + " " + p.category).toLowerCase().indexOf(q) === -1) return false;
      return true;
    });

    var html =
      '<section class="card">' +
      '<div class="toolbar">' +
      '<input id="pf-q" class="input" type="search" placeholder="搜索商品名称或分类…" value="' + esc(productFilter.query) + '" />' +
      '<select id="pf-s" class="select">' +
      '<option value="all"' + (productFilter.stockStatus === "all" ? " selected" : "") + '>全部库存状态</option>' +
      '<option value="low"' + (productFilter.stockStatus === "low" ? " selected" : "") + '>低库存</option>' +
      '<option value="out"' + (productFilter.stockStatus === "out" ? " selected" : "") + '>已售罄</option>' +
      '<option value="ok"' + (productFilter.stockStatus === "ok" ? " selected" : "") + '>库存充足</option>' +
      '</select></div>';

    if (list.length === 0) {
      html += '<div class="empty"><p>没有找到符合条件的商品。</p></div>';
    } else {
      html +=
        '<div class="table-wrap"><table><thead><tr>' +
        '<th>商品</th><th>分类</th><th class="num">零售价</th><th class="num">成本</th><th class="num">库存</th><th>状态</th><th>操作</th>' +
        '</tr></thead><tbody>' +
        list.map(function (p) {
          return (
            '<tr>' +
            '<td><strong>' + esc(p.name) + '</strong></td>' +
            '<td class="cell-nowrap"><span class="badge badge-cat">' + esc(p.category) + '</span></td>' +
            '<td class="num">' + fmtCents(p.sellPriceCents) + '</td>' +
            '<td class="num">' + (p.costPriceCents > 0 ? fmtCents(p.costPriceCents) : "--") + '</td>' +
            '<td class="num">' + p.stock + esc(p.unit) + '</td>' +
            '<td class="cell-nowrap">' + stockBadge(p) + '</td>' +
            '<td class="cell-nowrap">' +
            '<button type="button" class="btn btn-primary btn-sm" data-sell="' + esc(p.id) + '">卖货</button> ' +
            '<button type="button" class="btn btn-subtle btn-sm" data-rs="' + esc(p.id) + '">补货</button> ' +
            '<button type="button" class="btn btn-subtle btn-sm" data-edit="' + esc(p.id) + '">编辑</button> ' +
            '<button type="button" class="btn btn-ghost-danger btn-sm" data-del="' + esc(p.id) + '">删除</button>' +
            '</td></tr>'
          );
        }).join("") +
        '</tbody></table></div>';
    }
    html += '</section>';
    content.innerHTML = html;

    var qEl = content.querySelector("#pf-q");
    qEl.addEventListener("input", function () {
      productFilter.query = qEl.value;
      var pos = qEl.selectionStart;
      renderProducts(content);
      var nextQ = content.querySelector("#pf-q");
      if (nextQ) { nextQ.focus(); try { nextQ.setSelectionRange(pos, pos); } catch (_e) {} }
    });
    content.querySelector("#pf-s").addEventListener("change", function (e) {
      productFilter.stockStatus = e.target.value;
      render();
    });
    content.querySelectorAll("[data-sell]").forEach(function (b) {
      b.addEventListener("click", function () { openSaleModal(b.getAttribute("data-sell")); });
    });
    content.querySelectorAll("[data-rs]").forEach(function (b) {
      b.addEventListener("click", function () { openRestockModal(b.getAttribute("data-rs")); });
    });
    content.querySelectorAll("[data-edit]").forEach(function (b) {
      b.addEventListener("click", function () {
        var prod = state.products.find(function (p) { return p.id === b.getAttribute("data-edit"); });
        if (prod) openProductModal(prod);
      });
    });
    content.querySelectorAll("[data-del]").forEach(function (b) {
      b.addEventListener("click", function () {
        var prod = state.products.find(function (p) { return p.id === b.getAttribute("data-del"); });
        if (!prod) return;
        openConfirm("删除商品", "确定删除「" + prod.name + "」吗？删除不会抹掉历史销售金额。", "删除", function () {
          state.products = state.products.filter(function (p) { return p.id !== prod.id; });
          saveState();
          showToast("已删除商品");
          render();
        });
      });
    });
  }

  function renderSales(content) {
    var html = '<section class="card"><div class="card-head"><h2 class="card-title">销售流水（共 ' + state.sales.length + ' 笔）</h2></div>';
    if (state.sales.length === 0) {
      html += '<div class="empty"><p>还没有销售记录，点击右上角「记一笔销售」。</p></div>';
    } else {
      html +=
        '<div class="table-wrap"><table><thead><tr>' +
        '<th>日期</th><th>商品</th><th class="num">数量</th><th class="num">单价</th><th class="num">合计</th><th>收款</th><th>操作</th>' +
        '</tr></thead><tbody>' +
        state.sales.map(function (s) {
          return (
            '<tr>' +
            '<td class="cell-nowrap">' + esc(s.saleDate) + '</td>' +
            '<td><strong>' + esc(s.productName) + '</strong></td>' +
            '<td class="num">' + s.qty + esc(s.unit) + '</td>' +
            '<td class="num">' + fmtCents(s.unitPriceCents) + '</td>' +
            '<td class="num"><strong>' + fmtCents(s.totalCents) + '</strong></td>' +
            '<td class="cell-nowrap">' + esc(s.paymentMethod) + '</td>' +
            '<td class="cell-nowrap"><button type="button" class="btn btn-ghost-danger btn-sm" data-rollback="' + esc(s.id) + '">撤销并退库存</button></td>' +
            '</tr>'
          );
        }).join("") +
        '</tbody></table></div>';
    }
    html += '</section>';
    content.innerHTML = html;

    content.querySelectorAll("[data-rollback]").forEach(function (b) {
      b.addEventListener("click", function () {
        var sale = state.sales.find(function (s) { return s.id === b.getAttribute("data-rollback"); });
        if (!sale) return;
        openConfirm(
          "撤销销售记录",
          "确定撤销「" + sale.productName + " × " + sale.qty + "」吗？撤销后会自动把库存加回商品里。",
          "确认撤销",
          function () {
            var res = rollbackSaleOnState(state, sale.id);
            if (res.ok) {
              state = res.state;
              saveState();
              showToast("已撤销销售并退回库存 " + res.restoredQty);
              render();
            }
          }
        );
      });
    });
  }

  function renderRestock(content) {
    var lowList = getLowStockProducts(state.products);
    var html = '<div class="panel-grid">';
    html += '<section class="card"><div class="card-head"><h2 class="card-title">需要补货的商品（' + lowList.length + '）</h2></div>';
    if (lowList.length === 0) {
      html += '<div class="empty"><p>目前没有低于提醒线的商品。</p></div>';
    } else {
      html += '<div class="alert-list">' + lowList.map(function (p) {
        return (
          '<div class="alert-item' + (p.stock === 0 ? " is-empty" : "") + '">' +
          '<div class="alert-info"><div class="alert-name">' + esc(p.name) + '</div>' +
          '<div class="alert-sub">剩余 ' + p.stock + esc(p.unit) + '（提醒线 ' + p.lowStockThreshold + esc(p.unit) + '）</div></div>' +
          '<button type="button" class="btn btn-ok btn-sm" data-rs="' + esc(p.id) + '">立即补货</button></div>'
        );
      }).join("") + '</div>';
    }
    html += '</section>';

    html += '<section class="card"><div class="card-head"><h2 class="card-title">进货记录（' + state.restocks.length + '）</h2></div>';
    if (state.restocks.length === 0) {
      html += '<div class="empty"><p>还没有进货记录。</p></div>';
    } else {
      html += '<div class="table-wrap"><table><thead><tr><th>日期</th><th>商品</th><th class="num">数量</th><th class="num">进货成本</th></tr></thead><tbody>' +
        state.restocks.map(function (r) {
          return '<tr><td class="cell-nowrap">' + esc(r.restockDate) + '</td><td>' + esc(r.productName) + '</td><td class="num">+' + r.qty + esc(r.unit) + '</td><td class="num">' + (r.totalCostCents > 0 ? fmtCents(r.totalCostCents) : "--") + '</td></tr>';
        }).join("") + '</tbody></table></div>';
    }
    html += '</section></div>';
    content.innerHTML = html;

    content.querySelectorAll("[data-rs]").forEach(function (b) {
      b.addEventListener("click", function () { openRestockModal(b.getAttribute("data-rs")); });
    });
  }

  function renderStats(content) {
    var today = todayStr();
    var sum = computeSummary(state, today);
    var top = computeTopProducts(state.sales, 6);
    var trend = computeMonthlyTrend(state.sales, today);

    var topSvg = "";
    if (top.length === 0) {
      topSvg = '<div class="empty"><p>暂无销售数据，先记一笔销售就能看到热销排行。</p></div>';
    } else {
      var maxRev = Math.max.apply(null, top.map(function (t) { return t.revenueCents; }).concat([1]));
      var rowH = 38;
      var h = top.length * rowH + 12;
      topSvg = '<div class="chart-box"><svg class="svg-chart" viewBox="0 0 520 ' + h + '" role="img" aria-label="热销商品排行">';
      top.forEach(function (item, idx) {
        var y = idx * rowH + 8;
        var w = Math.max(4, Math.round((item.revenueCents / maxRev) * 260));
        topSvg +=
          '<text x="0" y="' + (y + 18) + '" class="svg-label">' + esc(item.name.slice(0, 12)) + '</text>' +
          '<rect x="135" y="' + (y + 6) + '" width="260" height="16" rx="6" class="svg-bar-bg"></rect>' +
          '<rect x="135" y="' + (y + 6) + '" width="' + w + '" height="16" rx="6" class="svg-bar-top"></rect>' +
          '<text x="405" y="' + (y + 18) + '" class="svg-val">' + esc(fmtCents(item.revenueCents)) + '</text>';
      });
      topSvg += '</svg></div>';
    }

    var maxMonth = Math.max.apply(null, trend.map(function (m) { return m.revenueCents; }).concat([1]));
    var trendSvg = '<div class="chart-box"><svg class="svg-chart" viewBox="0 0 520 200" role="img" aria-label="近 6 个月营收趋势">';
    trend.forEach(function (m, idx) {
      var x = 22 + idx * 82;
      var barH = Math.max(3, Math.round((m.revenueCents / maxMonth) * 120));
      var y = 152 - barH;
      trendSvg +=
        '<rect x="' + x + '" y="' + y + '" width="44" height="' + barH + '" rx="6" class="svg-bar"></rect>' +
        '<text x="' + (x + 22) + '" y="' + (y - 6) + '" text-anchor="middle" class="svg-val">' + (m.revenueCents > 0 ? Math.round(m.revenueCents / 100) : 0) + '</text>' +
        '<text x="' + (x + 22) + '" y="176" text-anchor="middle" class="svg-label">' + esc(m.month.slice(2)) + '</text>';
    });
    trendSvg += '</svg></div>';

    content.innerHTML =
      '<div class="kpi-grid">' +
      '<div class="kpi-card is-ok"><div class="kpi-label">本月营收</div><div class="kpi-value">' + fmtCents(sum.monthRevenueCents) + '</div></div>' +
      '<div class="kpi-card"><div class="kpi-label">本月估算毛利</div><div class="kpi-value">' + (sum.hasProfitData ? fmtCents(sum.monthProfitCents) : "--") + '</div><div class="kpi-hint">仅统计填了成本的商品</div></div>' +
      '<div class="kpi-card"><div class="kpi-label">库存总货值</div><div class="kpi-value">' + fmtCents(sum.totalStockValueCents) + '</div></div>' +
      '<div class="kpi-card' + (sum.lowStockCount > 0 ? " is-warn" : "") + '"><div class="kpi-label">待补货款数</div><div class="kpi-value">' + sum.lowStockCount + '</div></div>' +
      '</div>' +
      '<div class="panel-grid">' +
      '<section class="card"><div class="card-head"><h2 class="card-title">热销商品排行（按营收）</h2></div>' + topSvg + '</section>' +
      '<section class="card"><div class="card-head"><h2 class="card-title">近 6 个月营收趋势（元）</h2></div>' + trendSvg + '</section>' +
      '</div>';
  }

  function seedSampleData() {
    var today = todayStr();
    var nowIso = new Date().toISOString();
    var p1 = { id: "p-water", name: "农夫山泉 550ml", category: "饮料", unit: "瓶", sellPriceCents: 250, costPriceCents: 130, stock: 24, lowStockThreshold: 10 };
    var p2 = { id: "p-noodle", name: "老坛酸菜泡面", category: "食品", unit: "桶", sellPriceCents: 550, costPriceCents: 380, stock: 4, lowStockThreshold: 8 };
    var p3 = { id: "p-tissue", name: "抽纸 3 连包", category: "日用", unit: "提", sellPriceCents: 1290, costPriceCents: 820, stock: 0, lowStockThreshold: 5 };
    var p4 = { id: "p-milk", name: "纯牛奶 250ml×12", category: "饮料", unit: "箱", sellPriceCents: 3800, costPriceCents: 2700, stock: 9, lowStockThreshold: 4 };
    var d = new Date();
    var prevMonth = new Date(d.getFullYear(), d.getMonth() - 1, 12);
    var prevMonthStr = prevMonth.getFullYear() + "-" + String(prevMonth.getMonth() + 1).padStart(2, "0") + "-12";
    state = {
      products: [p1, p2, p3, p4],
      sales: [
        { id: uid("sale"), productId: p1.id, productName: p1.name, unit: p1.unit, qty: 6, unitPriceCents: 250, totalCents: 1500, costTotalCents: 780, hasCost: true, paymentMethod: "微信", saleDate: today, note: "", submitKey: uid("k"), createdAt: nowIso },
        { id: uid("sale"), productId: p4.id, productName: p4.name, unit: p4.unit, qty: 2, unitPriceCents: 3800, totalCents: 7600, costTotalCents: 5400, hasCost: true, paymentMethod: "支付宝", saleDate: today, note: "", submitKey: uid("k"), createdAt: nowIso },
        { id: uid("sale"), productId: p2.id, productName: p2.name, unit: p2.unit, qty: 8, unitPriceCents: 550, totalCents: 4400, costTotalCents: 3040, hasCost: true, paymentMethod: "现金", saleDate: prevMonthStr, note: "", submitKey: uid("k"), createdAt: nowIso },
        { id: uid("sale"), productId: p3.id, productName: p3.name, unit: p3.unit, qty: 5, unitPriceCents: 1290, totalCents: 6450, costTotalCents: 4100, hasCost: true, paymentMethod: "微信", saleDate: prevMonthStr, note: "", submitKey: uid("k"), createdAt: nowIso },
      ],
      restocks: [
        { id: uid("rs"), productId: p1.id, productName: p1.name, unit: p1.unit, qty: 30, unitCostCents: 130, totalCostCents: 3900, restockDate: prevMonthStr, note: "批发部进货", createdAt: nowIso },
      ],
    };
    saveState();
    showToast("已导入 4 款示例商品与销售记录");
    render();
  }

  function exportData() {
    var json = JSON.stringify(state, null, 2);
    openModal(
      "导出备份",
      '<p>复制下方文本或下载 JSON 文件，备份你的商品、库存与销售数据：</p>' +
        '<textarea class="textarea" rows="8" readonly>' + esc(json) + '</textarea>' +
        '<div class="modal-actions">' +
        '<button type="button" class="btn btn-subtle" id="exp-close">关闭</button>' +
        '<button type="button" class="btn btn-primary" id="exp-dl">下载备份文件</button>' +
        '</div>',
      function (body) {
        body.querySelector("#exp-close").addEventListener("click", closeModal);
        body.querySelector("#exp-dl").addEventListener("click", function () {
          try {
            var blob = new Blob([json], { type: "application/json;charset=utf-8" });
            var url = URL.createObjectURL(blob);
            var a = document.createElement("a");
            a.href = url;
            a.download = "small-shop-backup-" + todayStr() + ".json";
            document.body.appendChild(a);
            a.click();
            a.remove();
            URL.revokeObjectURL(url);
            showToast("备份文件已触发下载");
          } catch (_e) {
            showToast("请直接复制上方文本保存");
          }
        });
      }
    );
  }

  var VIEW_META = {
    dashboard: ["工作台", "卖了多少、剩多少货、该补哪些货，一目了然"],
    products: ["商品与库存", "登记商品价格、库存与低库存提醒线"],
    sales: ["销售记账", "卖出自动扣库存，严格拦截超卖与零库存"],
    restock: ["进货补货", "低库存自动列入清单，补货自动增加库存"],
    stats: ["经营统计", "按真实销售流水计算热销排行与月度趋势"],
  };

  function render() {
    document.querySelectorAll("[data-view]").forEach(function (btn) {
      btn.classList.toggle("is-active", btn.getAttribute("data-view") === currentView);
    });
    var meta = VIEW_META[currentView] || VIEW_META.dashboard;
    document.getElementById("page-title").textContent = meta[0];
    document.getElementById("page-subtitle").textContent = meta[1];
    document.getElementById("topbar-actions").innerHTML =
      '<button type="button" class="btn btn-subtle" id="btn-new-prod">+ 新增商品</button>' +
      '<button type="button" class="btn btn-primary" id="btn-new-sale">+ 记一笔销售</button>';
    document.getElementById("btn-new-prod").addEventListener("click", function () { openProductModal(null); });
    document.getElementById("btn-new-sale").addEventListener("click", function () { openSaleModal(null); });

    updateStorageNotice();
    var content = document.getElementById("content");
    if (currentView === "products") renderProducts(content);
    else if (currentView === "sales") renderSales(content);
    else if (currentView === "restock") renderRestock(content);
    else if (currentView === "stats") renderStats(content);
    else renderDashboard(content);
  }

  document.querySelectorAll("[data-view]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      currentView = btn.getAttribute("data-view");
      render();
    });
  });

  document.getElementById("btn-seed").addEventListener("click", seedSampleData);
  document.getElementById("btn-export").addEventListener("click", exportData);
  document.getElementById("btn-clear-all").addEventListener("click", function () {
    openConfirm("清空全部数据", "确定清空所有商品、销售与进货记录吗？清空后无法撤销。", "确认清空", function () {
      state = emptyState();
      saveState();
      showToast("已清空全部数据");
      render();
    });
  });

  document.getElementById("modal-close").addEventListener("click", closeModal);
  document.getElementById("modal-backdrop").addEventListener("click", function (e) {
    if (e.target === e.currentTarget) closeModal();
  });

  render();
})();
`;
}

export function buildSmallShopDemo(
  title = "小型商家库存与销售管理（小店经营管家）",
): GeneratedDemo {
  const assets: DemoAsset[] = [
    { path: DEMO_ENTRY, content: renderHtml(title) },
    { path: "styles.css", content: renderStyles() },
    { path: "app.js", content: renderAppJs() },
  ];
  const totalBytes = assets.reduce(
    (sum, a) => sum + Buffer.byteLength(a.content, "utf8"),
    0,
  );
  return { entry: DEMO_ENTRY, assets, totalBytes };
}
