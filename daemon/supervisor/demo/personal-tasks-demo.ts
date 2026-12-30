import { DEMO_ENTRY, type DemoAsset, type GeneratedDemo } from "./types";

/**
 * 个人事务与提醒管理（日程与待办小助手）静态交互原型生成器。
 *
 * 严格遵守 Stagent Demo 安全约束：
 * - 纯静态 HTML / CSS / JS，无外网请求、无 CDN、无字体外链（兼容 CSP connect-src 'none'）；
 * - 零内联 style= 属性（兼容 CSP style-src 'self'）；
 * - 零 window.alert / confirm / prompt，全部使用页面内模态框与校验提示；
 * - 所有用户文本经 escapeHtml 转义后渲染；
 * - localStorage 使用 try/catch 降级至内存模式。
 */

const PERSONAL_TASKS_INTENT_RE =
  /个人事务|日常事务|待办|待办清单|任务清单|要做的事|忘记要做|等.{0,4}回复|到期提醒|重复提醒|逾期|每天提醒|每周提醒|日程管理|备忘录/i;

export function isPersonalTasksIntent(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  if (PERSONAL_TASKS_INTENT_RE.test(t)) return true;
  return /任务|事情/.test(t) && /提醒|到期|逾期|回复/.test(t);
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
        <div class="brand-mark" aria-hidden="true">D</div>
        <div>
          <div class="brand-name">日程与待办</div>
          <div class="brand-sub">${escapeHtml(title)}</div>
        </div>
      </div>
      <nav class="nav" role="navigation" aria-label="功能菜单">
        <button type="button" class="nav-btn is-active" data-view="today">今日总览</button>
        <button type="button" class="nav-btn" data-view="tasks">全部事项</button>
        <button type="button" class="nav-btn" data-view="waiting">等待回复</button>
        <button type="button" class="nav-btn" data-view="recurring">重复提醒</button>
      </nav>
      <div class="sidebar-foot">
        <button type="button" class="btn btn-subtle btn-block" id="btn-seed">导入示例事项</button>
        <button type="button" class="btn btn-subtle btn-block" id="btn-export">导出备份</button>
        <button type="button" class="btn btn-ghost-danger btn-block" id="btn-clear-all">清空数据</button>
      </div>
    </aside>

    <div class="main-wrap">
      <header class="topbar">
        <div>
          <h1 id="page-title">今日总览</h1>
          <p id="page-subtitle" class="subtitle">打开就知道今天要做什么、哪些逾期了、在等谁回复</p>
        </div>
        <div class="topbar-actions" id="topbar-actions"></div>
      </header>

      <div id="storage-notice" class="notice" hidden></div>

      <main id="content" class="content" tabindex="-1"></main>
    </div>
  </div>

  <nav class="mobile-nav" aria-label="底部导航">
    <button type="button" class="mnav-btn is-active" data-view="today">今日</button>
    <button type="button" class="mnav-btn" data-view="tasks">事项</button>
    <button type="button" class="mnav-btn" data-view="waiting">等回复</button>
    <button type="button" class="mnav-btn" data-view="recurring">重复</button>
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
  --bg: #f6f4ef;
  --surface: #ffffff;
  --surface-soft: #faf9f6;
  --ink: #1f2328;
  --ink-muted: #5c6470;
  --line: #e4dfd5;
  --accent: #2c6e63;
  --accent-hover: #21574e;
  --accent-soft: #e6f2ef;
  --warn: #b25a09;
  --warn-soft: #fff2e0;
  --danger: #b42318;
  --danger-soft: #feeceb;
  --info: #1d57a8;
  --info-soft: #e9f2fe;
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
.kpi-card.is-danger { border-color: #f3c4c0; background: #fffbfa; }
.kpi-card.is-info { border-color: #c5dcf9; background: #f8fbff; }
.kpi-label { font-size: 12px; color: var(--ink-muted); font-weight: 500; }
.kpi-value { font-size: 28px; font-weight: 700; margin-top: 6px; font-variant-numeric: tabular-nums; }
.kpi-card.is-danger .kpi-value { color: var(--danger); }
.kpi-card.is-info .kpi-value { color: var(--info); }
.kpi-hint { font-size: 12px; color: var(--ink-muted); margin-top: 4px; }

.panel-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr);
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
  border: 1px solid #d2cbc0;
  border-radius: 8px;
  padding: 8px 11px;
  width: 100%;
}
.input:focus, .select:focus, .textarea:focus {
  outline: 2px solid var(--accent-soft);
  border-color: var(--accent);
}
.textarea { resize: vertical; min-height: 68px; }

.btn {
  appearance: none; border: 1px solid transparent; border-radius: 8px;
  font: inherit; font-size: 13px; font-weight: 600;
  padding: 8px 14px; cursor: pointer; white-space: nowrap;
}
.btn-primary { background: var(--accent); color: #fff; }
.btn-primary:hover { background: var(--accent-hover); }
.btn-subtle { background: var(--surface-soft); color: var(--ink); border-color: var(--line); }
.btn-subtle:hover { background: #efece5; }
.btn-sm { padding: 5px 10px; font-size: 12px; }
.btn-danger { background: var(--danger); color: #fff; }
.btn-ghost-danger { background: transparent; color: var(--danger); border-color: #f3c4c0; }
.btn-ghost-danger:hover { background: var(--danger-soft); }
.btn-block { width: 100%; text-align: center; }

.task-list { display: grid; gap: 10px; }
.task-item {
  display: flex; align-items: flex-start; justify-content: space-between; gap: 12px;
  padding: 12px 14px;
  background: var(--surface-soft);
  border: 1px solid var(--line);
  border-radius: 10px;
}
.task-item.is-overdue { border-color: #f3c4c0; background: #fff9f8; }
.task-item.is-done { opacity: 0.72; }
.task-main { min-width: 0; flex: 1 1 auto; }
.task-title { font-weight: 600; font-size: 14px; word-break: break-word; }
.task-item.is-done .task-title { text-decoration: line-through; color: var(--ink-muted); }
.task-meta { margin-top: 4px; display: flex; flex-wrap: wrap; gap: 6px 10px; font-size: 12px; color: var(--ink-muted); align-items: center; }
.task-actions { display: flex; gap: 6px; flex-wrap: wrap; justify-content: flex-end; flex-shrink: 0; }

.badge {
  display: inline-flex; align-items: center;
  padding: 2px 8px; border-radius: 999px;
  font-size: 11px; font-weight: 600; white-space: nowrap;
}
.badge-todo { background: var(--accent-soft); color: var(--accent); }
.badge-waiting { background: var(--info-soft); color: var(--info); }
.badge-done { background: #eceae4; color: #5c6470; }
.badge-overdue { background: var(--danger-soft); color: var(--danger); }
.badge-urgent { background: var(--danger-soft); color: var(--danger); }
.badge-high { background: var(--warn-soft); color: var(--warn); }
.badge-normal { background: #efece5; color: var(--ink-muted); }
.badge-cat { background: #f0eee9; color: #434a54; }

.table-wrap { width: 100%; overflow-x: auto; -webkit-overflow-scrolling: touch; }
table { width: 100%; border-collapse: collapse; font-size: 13px; }
th, td { padding: 10px 10px; text-align: left; border-bottom: 1px solid var(--line); vertical-align: middle; }
th { font-size: 12px; font-weight: 600; color: var(--ink-muted); background: var(--surface-soft); white-space: nowrap; }
tr:last-child td { border-bottom: 0; }
.cell-nowrap { white-space: nowrap; }

.empty {
  text-align: center; padding: 30px 16px; color: var(--ink-muted);
  background: var(--surface-soft); border: 1px dashed #d7d0c4; border-radius: 10px;
}
.empty p { margin: 0 0 12px; }

.form-grid { display: grid; gap: 12px; }
.form-row { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.field { display: grid; gap: 5px; font-size: 13px; }
.field label { font-weight: 600; color: #363d47; }
.form-error {
  padding: 9px 12px; border-radius: 8px;
  background: var(--danger-soft); color: var(--danger);
  font-size: 13px; font-weight: 500;
}
.modal-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 6px; }

.modal-backdrop {
  position: fixed; inset: 0; background: rgba(20, 24, 31, 0.42);
  display: grid; place-items: center; padding: 16px; z-index: 40;
}
.modal-backdrop[hidden] { display: none; }
.modal-card {
  width: min(500px, 100%); max-height: 90vh; overflow-y: auto;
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
  background: #1f2328; color: #fff; padding: 10px 16px;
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
  .task-item { flex-direction: column; }
  .task-actions { width: 100%; justify-content: flex-start; }
  .table-wrap table { min-width: 560px; }
  .mobile-nav {
    position: fixed; left: 0; right: 0; bottom: 0; z-index: 30;
    background: var(--surface); border-top: 1px solid var(--line);
    display: grid; grid-template-columns: repeat(4, minmax(0, 1fr));
    padding: 6px 4px;
  }
  .mnav-btn {
    border: 0; background: transparent; padding: 8px 4px;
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

  var STORAGE_KEY = "stagent_personal_tasks_v1";
  var memoryFallback = null;
  var storageMode = "local";

  function todayStr() {
    var d = new Date();
    var y = d.getFullYear();
    var m = String(d.getMonth() + 1).padStart(2, "0");
    var day = String(d.getDate()).padStart(2, "0");
    return y + "-" + m + "-" + day;
  }

  function addDaysStr(dateStr, days) {
    var parts = String(dateStr || todayStr()).split("-").map(Number);
    var d = new Date(parts[0], (parts[1] || 1) - 1, parts[2] || 1);
    d.setDate(d.getDate() + days);
    return (
      d.getFullYear() +
      "-" +
      String(d.getMonth() + 1).padStart(2, "0") +
      "-" +
      String(d.getDate()).padStart(2, "0")
    );
  }

  function addMonthsStr(dateStr, months) {
    var parts = String(dateStr || todayStr()).split("-").map(Number);
    var y = parts[0];
    var m = (parts[1] || 1) - 1 + months;
    var day = parts[2] || 1;
    var d = new Date(y, m, 1);
    var maxDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    d.setDate(Math.min(day, maxDay));
    return (
      d.getFullYear() +
      "-" +
      String(d.getMonth() + 1).padStart(2, "0") +
      "-" +
      String(d.getDate()).padStart(2, "0")
    );
  }

  function nextDueDate(dueDate, recurrence) {
    var base = dueDate || todayStr();
    if (recurrence === "daily") return addDaysStr(base, 1);
    if (recurrence === "weekly") return addDaysStr(base, 7);
    if (recurrence === "monthly") return addMonthsStr(base, 1);
    return base;
  }

  function isOverdue(task, refToday) {
    if (!task || task.status === "done") return false;
    if (!task.dueDate) return false;
    return task.dueDate < (refToday || todayStr());
  }

  function computeSummary(tasks, refToday) {
    var today = refToday || todayStr();
    var list = Array.isArray(tasks) ? tasks : [];
    var dueToday = 0;
    var overdue = 0;
    var waiting = 0;
    var done = 0;
    var recurring = 0;
    var completedRuns = 0;
    for (var i = 0; i < list.length; i++) {
      var t = list[i];
      completedRuns += Number(t.completedCount || 0);
      if (t.recurrence && t.recurrence !== "none") recurring++;
      if (t.status === "done") {
        done++;
        continue;
      }
      if (t.status === "waiting") waiting++;
      if (t.dueDate && t.dueDate < today) overdue++;
      else if (t.dueDate === today) dueToday++;
    }
    return {
      total: list.length,
      dueToday: dueToday,
      overdue: overdue,
      waiting: waiting,
      done: done,
      recurring: recurring,
      completedRuns: completedRuns,
    };
  }

  function filterTasks(tasks, opts) {
    var q = String((opts && opts.query) || "").trim().toLowerCase();
    var status = (opts && opts.status) || "all";
    var category = (opts && opts.category) || "all";
    var refToday = (opts && opts.today) || todayStr();
    var list = Array.isArray(tasks) ? tasks : [];
    return list.filter(function (t) {
      if (status === "overdue") {
        if (!isOverdue(t, refToday)) return false;
      } else if (status !== "all" && t.status !== status) {
        return false;
      }
      if (category !== "all" && t.category !== category) return false;
      if (q) {
        var hay = [t.title, t.category, t.waitingOn, t.note].join(" ").toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });
  }

  function applyCompleteTask(task, refToday) {
    var nowIso = new Date().toISOString();
    var prevCount = Number(task.completedCount || 0);
    if (task.recurrence && task.recurrence !== "none") {
      var baseDate = task.dueDate && task.dueDate >= refToday ? task.dueDate : refToday;
      return Object.assign({}, task, {
        status: "todo",
        dueDate: nextDueDate(baseDate, task.recurrence),
        completedCount: prevCount + 1,
        lastCompletedAt: nowIso,
        updatedAt: nowIso,
      });
    }
    return Object.assign({}, task, {
      status: "done",
      completedCount: prevCount + 1,
      lastCompletedAt: nowIso,
      updatedAt: nowIso,
    });
  }

  if (typeof window !== "undefined") {
    window.__TASKS_CALC__ = {
      todayStr: todayStr,
      nextDueDate: nextDueDate,
      isOverdue: isOverdue,
      computeSummary: computeSummary,
      filterTasks: filterTasks,
      applyCompleteTask: applyCompleteTask,
    };
  }

  function emptyState() {
    return { tasks: [] };
  }

  function loadState() {
    try {
      var raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return emptyState();
      var parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.tasks)) return emptyState();
      return parsed;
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
  var currentView = "today";
  var filters = { query: "", status: "all", category: "all" };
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
    toastTimer = setTimeout(function () {
      el.hidden = true;
    }, 2600);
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
    var titleEl = document.getElementById("modal-title");
    var bodyEl = document.getElementById("modal-body");
    if (!backdrop || !titleEl || !bodyEl) return;
    titleEl.textContent = title;
    bodyEl.innerHTML = bodyHtml;
    backdrop.hidden = false;
    if (typeof onReady === "function") onReady(bodyEl);
  }

  function closeModal() {
    var backdrop = document.getElementById("modal-backdrop");
    if (backdrop) backdrop.hidden = true;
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

  var CATEGORIES = ["工作", "生活", "采购", "学习", "健康", "其他"];
  var STATUS_LABEL = { todo: "待办", waiting: "等待回复", done: "已完成" };
  var RECURRENCE_LABEL = { none: "不重复", daily: "每天", weekly: "每周", monthly: "每月" };
  var PRIORITY_LABEL = { normal: "普通", high: "重要", urgent: "紧急" };

  function statusBadge(task, refToday) {
    if (isOverdue(task, refToday)) {
      return '<span class="badge badge-overdue">已逾期</span>';
    }
    var cls = task.status === "waiting" ? "badge-waiting" : task.status === "done" ? "badge-done" : "badge-todo";
    return '<span class="badge ' + cls + '">' + esc(STATUS_LABEL[task.status] || "待办") + '</span>';
  }

  function priorityBadge(p) {
    if (p === "urgent") return '<span class="badge badge-urgent">紧急</span>';
    if (p === "high") return '<span class="badge badge-high">重要</span>';
    return '<span class="badge badge-normal">普通</span>';
  }

  function openTaskModal(existing) {
    var isEdit = Boolean(existing);
    var t = existing || {
      title: "",
      category: "工作",
      dueDate: todayStr(),
      priority: "normal",
      recurrence: "none",
      status: "todo",
      waitingOn: "",
      note: "",
    };
    var catOpts = CATEGORIES.map(function (c) {
      return '<option value="' + esc(c) + '"' + (t.category === c ? " selected" : "") + '>' + esc(c) + '</option>';
    }).join("");
    var bodyHtml =
      '<form id="task-form" class="form-grid" novalidate>' +
      '<div class="field"><label for="t-title">事项名称 *</label>' +
      '<input id="t-title" class="input" type="text" maxlength="80" placeholder="例如：交房租、确认报价回复、买牛奶" value="' + esc(t.title) + '" /></div>' +
      '<div class="form-row">' +
      '<div class="field"><label for="t-cat">分类</label><select id="t-cat" class="select">' + catOpts + '</select></div>' +
      '<div class="field"><label for="t-due">到期日期 *</label><input id="t-due" class="input" type="date" value="' + esc(t.dueDate || todayStr()) + '" /></div>' +
      '</div>' +
      '<div class="form-row">' +
      '<div class="field"><label for="t-status">状态</label><select id="t-status" class="select">' +
      '<option value="todo"' + (t.status === "todo" ? " selected" : "") + '>待办</option>' +
      '<option value="waiting"' + (t.status === "waiting" ? " selected" : "") + '>等待回复</option>' +
      '<option value="done"' + (t.status === "done" ? " selected" : "") + '>已完成</option>' +
      '</select></div>' +
      '<div class="field"><label for="t-rec">重复提醒</label><select id="t-rec" class="select">' +
      '<option value="none"' + (t.recurrence === "none" ? " selected" : "") + '>不重复</option>' +
      '<option value="daily"' + (t.recurrence === "daily" ? " selected" : "") + '>每天</option>' +
      '<option value="weekly"' + (t.recurrence === "weekly" ? " selected" : "") + '>每周</option>' +
      '<option value="monthly"' + (t.recurrence === "monthly" ? " selected" : "") + '>每月</option>' +
      '</select></div>' +
      '</div>' +
      '<div class="form-row">' +
      '<div class="field"><label for="t-prio">重要程度</label><select id="t-prio" class="select">' +
      '<option value="normal"' + (t.priority === "normal" ? " selected" : "") + '>普通</option>' +
      '<option value="high"' + (t.priority === "high" ? " selected" : "") + '>重要</option>' +
      '<option value="urgent"' + (t.priority === "urgent" ? " selected" : "") + '>紧急</option>' +
      '</select></div>' +
      '<div class="field"><label for="t-wait">在等谁回复（选填）</label><input id="t-wait" class="input" type="text" maxlength="40" placeholder="如：王经理 / 物业 / 快递" value="' + esc(t.waitingOn || "") + '" /></div>' +
      '</div>' +
      '<div class="field"><label for="t-note">备注（选填）</label><textarea id="t-note" class="textarea" maxlength="300" placeholder="写下补充说明或联系方式">' + esc(t.note || "") + '</textarea></div>' +
      '<div id="t-err" class="form-error" hidden></div>' +
      '<div class="modal-actions">' +
      '<button type="button" class="btn btn-subtle" id="t-cancel">取消</button>' +
      '<button type="submit" class="btn btn-primary">' + (isEdit ? "保存修改" : "添加事项") + '</button>' +
      '</div></form>';

    openModal(isEdit ? "编辑事项" : "新增事项", bodyHtml, function (body) {
      var form = body.querySelector("#task-form");
      var errEl = body.querySelector("#t-err");
      body.querySelector("#t-cancel").addEventListener("click", closeModal);
      form.addEventListener("submit", function (e) {
        e.preventDefault();
        var title = body.querySelector("#t-title").value.trim();
        var dueDate = body.querySelector("#t-due").value.trim();
        var status = body.querySelector("#t-status").value;
        var waitingOn = body.querySelector("#t-wait").value.trim();
        if (!title) {
          errEl.textContent = "请填写事项名称。";
          errEl.hidden = false;
          return;
        }
        if (!dueDate) {
          errEl.textContent = "请选择到期日期。";
          errEl.hidden = false;
          return;
        }
        var nowIso = new Date().toISOString();
        var payload = {
          title: title,
          category: body.querySelector("#t-cat").value,
          dueDate: dueDate,
          status: status,
          recurrence: body.querySelector("#t-rec").value,
          priority: body.querySelector("#t-prio").value,
          waitingOn: waitingOn,
          note: body.querySelector("#t-note").value.trim(),
          updatedAt: nowIso,
        };
        if (isEdit) {
          state.tasks = state.tasks.map(function (item) {
            return item.id === existing.id ? Object.assign({}, item, payload) : item;
          });
          showToast("已保存修改");
        } else {
          state.tasks.unshift(
            Object.assign(
              {
                id: uid("task"),
                completedCount: 0,
                createdAt: nowIso,
              },
              payload
            )
          );
          showToast("已新增事项");
        }
        saveState();
        closeModal();
        render();
      });
    });
  }

  function completeTaskById(id) {
    var today = todayStr();
    var target = state.tasks.find(function (t) { return t.id === id; });
    if (!target) return;
    var updated = applyCompleteTask(target, today);
    state.tasks = state.tasks.map(function (t) { return t.id === id ? updated : t; });
    saveState();
    if (target.recurrence && target.recurrence !== "none") {
      showToast("已完成本次，下次到期已推至 " + updated.dueDate);
    } else {
      showToast("已标记为完成");
    }
    render();
  }

  function toggleWaitingById(id) {
    var target = state.tasks.find(function (t) { return t.id === id; });
    if (!target) return;
    var nextStatus = target.status === "waiting" ? "todo" : "waiting";
    state.tasks = state.tasks.map(function (t) {
      return t.id === id ? Object.assign({}, t, { status: nextStatus, updatedAt: new Date().toISOString() }) : t;
    });
    saveState();
    showToast(nextStatus === "waiting" ? "已移入等待回复" : "已恢复为待办");
    render();
  }

  function deleteTaskById(id) {
    var target = state.tasks.find(function (t) { return t.id === id; });
    if (!target) return;
    openConfirm("删除事项", "确定要删除「" + target.title + "」吗？删除后无法恢复。", "删除", function () {
      state.tasks = state.tasks.filter(function (t) { return t.id !== id; });
      saveState();
      showToast("已删除事项");
      render();
    });
  }

  function taskItemHtml(t, today) {
    var overdue = isOverdue(t, today);
    var recLabel = t.recurrence && t.recurrence !== "none" ? " · 重复：" + RECURRENCE_LABEL[t.recurrence] : "";
    var waitLabel = t.waitingOn ? " · 等 " + esc(t.waitingOn) + " 回复" : "";
    var runLabel = t.completedCount > 0 ? " · 已完成 " + t.completedCount + " 次" : "";
    var cls = "task-item" + (overdue ? " is-overdue" : "") + (t.status === "done" ? " is-done" : "");
    return (
      '<div class="' + cls + '">' +
      '<div class="task-main">' +
      '<div class="task-title">' + esc(t.title) + '</div>' +
      '<div class="task-meta">' +
      statusBadge(t, today) +
      priorityBadge(t.priority) +
      '<span class="badge badge-cat">' + esc(t.category) + '</span>' +
      '<span>到期：' + esc(t.dueDate) + esc(recLabel) + waitLabel + esc(runLabel) + '</span>' +
      '</div>' +
      (t.note ? '<div class="task-meta">备注：' + esc(t.note) + '</div>' : '') +
      '</div>' +
      '<div class="task-actions">' +
      (t.status !== "done"
        ? '<button type="button" class="btn btn-primary btn-sm" data-act="done" data-id="' + esc(t.id) + '">' + (t.recurrence !== "none" ? "完成本次" : "完成") + '</button>'
        : '') +
      (t.status !== "done"
        ? '<button type="button" class="btn btn-subtle btn-sm" data-act="wait" data-id="' + esc(t.id) + '">' + (t.status === "waiting" ? "转为待办" : "等回复") + '</button>'
        : '') +
      '<button type="button" class="btn btn-subtle btn-sm" data-act="edit" data-id="' + esc(t.id) + '">编辑</button>' +
      '<button type="button" class="btn btn-ghost-danger btn-sm" data-act="del" data-id="' + esc(t.id) + '">删除</button>' +
      '</div></div>'
    );
  }

  function bindTaskActions(container) {
    container.querySelectorAll("[data-act]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var act = btn.getAttribute("data-act");
        var id = btn.getAttribute("data-id");
        if (act === "done") completeTaskById(id);
        else if (act === "wait") toggleWaitingById(id);
        else if (act === "edit") {
          var item = state.tasks.find(function (t) { return t.id === id; });
          if (item) openTaskModal(item);
        } else if (act === "del") deleteTaskById(id);
      });
    });
  }

  function renderTodayView(content) {
    var today = todayStr();
    var sum = computeSummary(state.tasks, today);
    var overdueList = state.tasks.filter(function (t) { return t.status !== "waiting" && isOverdue(t, today); });
    var todayList = state.tasks.filter(function (t) { return t.status !== "done" && t.status !== "waiting" && t.dueDate === today; });
    var waitingList = state.tasks.filter(function (t) { return t.status === "waiting"; });

    var html =
      '<div class="kpi-grid">' +
      '<div class="kpi-card"><div class="kpi-label">今日待办</div><div class="kpi-value">' + sum.dueToday + '</div><div class="kpi-hint">含今日到期事项</div></div>' +
      '<div class="kpi-card' + (sum.overdue > 0 ? " is-danger" : "") + '"><div class="kpi-label">已逾期</div><div class="kpi-value">' + sum.overdue + '</div><div class="kpi-hint">建议优先处理</div></div>' +
      '<div class="kpi-card' + (sum.waiting > 0 ? " is-info" : "") + '"><div class="kpi-label">等待回复</div><div class="kpi-value">' + sum.waiting + '</div><div class="kpi-hint">独立列在右侧跟进</div></div>' +
      '<div class="kpi-card"><div class="kpi-label">已完成</div><div class="kpi-value">' + sum.done + '</div><div class="kpi-hint">累计打卡 ' + sum.completedRuns + ' 次</div></div>' +
      '</div>';

    if (state.tasks.length === 0) {
      html +=
        '<div class="card"><div class="empty">' +
        '<p>还没有任何事项。现在就记下今天要做的第一件事，或者先导入几条示例体验。</p>' +
        '<button type="button" class="btn btn-primary" id="empty-add">新增第一条事项</button> ' +
        '<button type="button" class="btn btn-subtle" id="empty-seed">导入示例事项</button>' +
        '</div></div>';
      content.innerHTML = html;
      content.querySelector("#empty-add").addEventListener("click", function () { openTaskModal(null); });
      content.querySelector("#empty-seed").addEventListener("click", seedSampleData);
      return;
    }

    html += '<div class="panel-grid">';
    html += '<section class="card"><div class="card-head"><h2 class="card-title">今天要处理 &amp; 已逾期</h2></div>';
    var focus = overdueList.concat(todayList.filter(function (t) { return !isOverdue(t, today); }));
    if (focus.length === 0) {
      html += '<div class="empty"><p>今天和逾期事项都清完啦。</p></div>';
    } else {
      html += '<div class="task-list">' + focus.map(function (t) { return taskItemHtml(t, today); }).join("") + '</div>';
    }
    html += '</section>';

    html += '<section class="card"><div class="card-head"><h2 class="card-title">等待他人回复</h2></div>';
    if (waitingList.length === 0) {
      html += '<div class="empty"><p>目前没有需要等回复的事项。</p></div>';
    } else {
      html += '<div class="task-list">' + waitingList.map(function (t) { return taskItemHtml(t, today); }).join("") + '</div>';
    }
    html += '</section></div>';

    content.innerHTML = html;
    bindTaskActions(content);
  }

  function renderTasksView(content, presetStatus) {
    var today = todayStr();
    var activeStatus = presetStatus || filters.status;
    var list = filterTasks(state.tasks, {
      query: filters.query,
      status: activeStatus,
      category: filters.category,
      today: today,
    });
    if (currentView === "recurring") {
      list = list.filter(function (t) { return t.recurrence && t.recurrence !== "none"; });
    }

    var catOpts = '<option value="all">全部分类</option>' + CATEGORIES.map(function (c) {
      return '<option value="' + esc(c) + '"' + (filters.category === c ? " selected" : "") + '>' + esc(c) + '</option>';
    }).join("");

    var toolbar =
      '<div class="toolbar">' +
      '<input id="f-query" class="input" type="search" placeholder="搜索事项名称、联系人或备注…" value="' + esc(filters.query) + '" />' +
      (presetStatus
        ? ''
        : '<select id="f-status" class="select">' +
          '<option value="all"' + (activeStatus === "all" ? " selected" : "") + '>全部状态</option>' +
          '<option value="overdue"' + (activeStatus === "overdue" ? " selected" : "") + '>已逾期</option>' +
          '<option value="todo"' + (activeStatus === "todo" ? " selected" : "") + '>待办</option>' +
          '<option value="waiting"' + (activeStatus === "waiting" ? " selected" : "") + '>等待回复</option>' +
          '<option value="done"' + (activeStatus === "done" ? " selected" : "") + '>已完成</option>' +
          '</select>') +
      '<select id="f-cat" class="select">' + catOpts + '</select>' +
      '</div>';

    var body = "";
    if (list.length === 0) {
      body = '<div class="empty"><p>没有找到符合条件的事项。</p></div>';
    } else {
      body =
        '<div class="table-wrap"><table><thead><tr>' +
        '<th>事项</th><th>分类</th><th>状态</th><th>到期日期</th><th>重复</th><th>操作</th>' +
        '</tr></thead><tbody>' +
        list.map(function (t) {
          return (
            '<tr>' +
            '<td><strong>' + esc(t.title) + '</strong>' + (t.waitingOn ? '<br/><span class="subtitle">等 ' + esc(t.waitingOn) + ' 回复</span>' : '') + '</td>' +
            '<td class="cell-nowrap"><span class="badge badge-cat">' + esc(t.category) + '</span></td>' +
            '<td class="cell-nowrap">' + statusBadge(t, today) + '</td>' +
            '<td class="cell-nowrap">' + esc(t.dueDate) + '</td>' +
            '<td class="cell-nowrap">' + esc(RECURRENCE_LABEL[t.recurrence] || "不重复") + '</td>' +
            '<td class="cell-nowrap">' +
            (t.status !== "done" ? '<button type="button" class="btn btn-primary btn-sm" data-act="done" data-id="' + esc(t.id) + '">完成</button> ' : '') +
            '<button type="button" class="btn btn-subtle btn-sm" data-act="edit" data-id="' + esc(t.id) + '">编辑</button> ' +
            '<button type="button" class="btn btn-ghost-danger btn-sm" data-act="del" data-id="' + esc(t.id) + '">删除</button>' +
            '</td></tr>'
          );
        }).join("") +
        '</tbody></table></div>';
    }

    content.innerHTML = '<section class="card">' + toolbar + body + '</section>';
    var qEl = content.querySelector("#f-query");
    if (qEl) {
      qEl.addEventListener("input", function () {
        filters.query = qEl.value;
        var pos = qEl.selectionStart;
        renderTasksView(content, presetStatus);
        var nextQ = content.querySelector("#f-query");
        if (nextQ) { nextQ.focus(); try { nextQ.setSelectionRange(pos, pos); } catch (_e) {} }
      });
    }
    var sEl = content.querySelector("#f-status");
    if (sEl) sEl.addEventListener("change", function () { filters.status = sEl.value; render(); });
    var cEl = content.querySelector("#f-cat");
    if (cEl) cEl.addEventListener("change", function () { filters.category = cEl.value; render(); });
    bindTaskActions(content);
  }

  function seedSampleData() {
    var today = todayStr();
    var yesterday = addDaysStr(today, -2);
    var nextWeek = addDaysStr(today, 5);
    var nowIso = new Date().toISOString();
    state.tasks = [
      { id: uid("task"), title: "回复物业确认车位续费", category: "生活", dueDate: yesterday, priority: "urgent", recurrence: "none", status: "todo", waitingOn: "", note: "记得带业主卡", completedCount: 0, createdAt: nowIso, updatedAt: nowIso },
      { id: uid("task"), title: "核对本周报销单据", category: "工作", dueDate: today, priority: "high", recurrence: "weekly", status: "todo", waitingOn: "", note: "拍照留底", completedCount: 2, createdAt: nowIso, updatedAt: nowIso },
      { id: uid("task"), title: "等李老师确认周末上课时间", category: "学习", dueDate: today, priority: "normal", recurrence: "none", status: "waiting", waitingOn: "李老师", note: "昨天已发微信", completedCount: 0, createdAt: nowIso, updatedAt: nowIso },
      { id: uid("task"), title: "交房租与水电费", category: "生活", dueDate: nextWeek, priority: "high", recurrence: "monthly", status: "todo", waitingOn: "", note: "每月按时提醒", completedCount: 3, createdAt: nowIso, updatedAt: nowIso },
      { id: uid("task"), title: "喝水 8 杯与晚间散步", category: "健康", dueDate: today, priority: "normal", recurrence: "daily", status: "todo", waitingOn: "", note: "保持习惯", completedCount: 5, createdAt: nowIso, updatedAt: nowIso },
      { id: uid("task"), title: "买齐下周早餐食材", category: "采购", dueDate: yesterday, priority: "normal", recurrence: "none", status: "done", waitingOn: "", note: "鸡蛋、牛奶、燕麦", completedCount: 1, createdAt: nowIso, updatedAt: nowIso },
    ];
    saveState();
    showToast("已导入 6 条示例事项");
    render();
  }

  function exportData() {
    var json = JSON.stringify(state, null, 2);
    openModal(
      "导出备份",
      '<p>你可以复制下方备份文本，或点击下载为 JSON 文件保存：</p>' +
        '<textarea class="textarea" rows="8" readonly id="exp-text">' + esc(json) + '</textarea>' +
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
            a.download = "personal-tasks-backup-" + todayStr() + ".json";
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
    today: ["今日总览", "打开就知道今天要做什么、哪些逾期了、在等谁回复"],
    tasks: ["全部事项", "按关键词、状态与分类查找所有事项"],
    waiting: ["等待回复", "单独跟进需要等别人确认或反馈的事情"],
    recurring: ["重复提醒", "完成后自动推到下一次到期日"],
  };

  function render() {
    document.querySelectorAll("[data-view]").forEach(function (btn) {
      btn.classList.toggle("is-active", btn.getAttribute("data-view") === currentView);
    });
    var meta = VIEW_META[currentView] || VIEW_META.today;
    document.getElementById("page-title").textContent = meta[0];
    document.getElementById("page-subtitle").textContent = meta[1];
    document.getElementById("topbar-actions").innerHTML =
      '<button type="button" class="btn btn-primary" id="btn-new-task">+ 新增事项</button>';
    document.getElementById("btn-new-task").addEventListener("click", function () { openTaskModal(null); });

    updateStorageNotice();
    var content = document.getElementById("content");
    if (currentView === "today") renderTodayView(content);
    else if (currentView === "waiting") renderTasksView(content, "waiting");
    else if (currentView === "recurring") renderTasksView(content, "all");
    else renderTasksView(content, null);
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
    openConfirm("清空全部数据", "确定清空所有事项记录吗？清空后无法撤销。", "确认清空", function () {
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

export function buildPersonalTasksDemo(
  title = "个人事务与提醒管理（日程与待办小助手）",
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
