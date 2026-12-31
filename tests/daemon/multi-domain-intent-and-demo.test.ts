import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { afterEach, describe, expect, it } from "vitest";
import {
  isEffectiveBusinessInput,
  rebuildSchemeFromCorpus,
} from "../../src/lib/journey/scheme-draft";
import { DemoChatAdapter } from "../../daemon/chat/demo-adapter";
import {
  buildDemoFromRequirements,
  buildPersonalTasksDemo,
  buildSmallShopDemo,
  isPersonalTasksIntent,
  isSmallShopIntent,
  isStudioManagerIntent,
} from "../../daemon/supervisor/demo/demo-generator";
import {
  MAX_DEMO_FILE_BYTES,
  byteLengthOf,
} from "../../daemon/supervisor/demo/types";
import { createDaemon, type StagentDaemon } from "../../daemon/server";
import { git } from "../helpers/git";
import { safeRmSync } from "../helpers/tmp";

const TASKS_PROMPT =
  "我平时事情太多，总是忘记哪些今天要做、哪些已经逾期了，还有些事在等别人回复。每周和每月还有重复要做的事，想做个简单的待办清单管起来。";

const SHOP_PROMPT =
  "我开了个小店卖日用品和零食，每天卖出东西总是记不住还剩多少库存，经常缺货才发现。想做个工具管商品、库存、进货补货和每天销售，还能看哪些最热销。";

const STUDIO_PROMPT =
  "我现在有一个小工作室，每天会有客户来找我做东西，有些客户会先付定金，有些是做好以后才付款。我想知道谁还没付款、这个月赚了多少钱。";

interface TasksCalc {
  nextDueDate: (dueDate: string, recurrence: string) => string;
  isOverdue: (task: Record<string, unknown>, refToday?: string) => boolean;
  computeSummary: (
    tasks: Record<string, unknown>[],
    refToday?: string,
  ) => {
    total: number;
    dueToday: number;
    overdue: number;
    waiting: number;
    done: number;
    recurring: number;
    completedRuns: number;
  };
  filterTasks: (
    tasks: Record<string, unknown>[],
    opts: {
      query?: string;
      status?: string;
      category?: string;
      today?: string;
    },
  ) => Record<string, unknown>[];
  applyCompleteTask: (
    task: Record<string, unknown>,
    refToday: string,
  ) => Record<string, unknown>;
}

interface ShopCalc {
  parseYuanToCents: (raw: unknown) => number;
  validateSale: (
    product: Record<string, unknown> | null,
    qty: number,
    unitPriceCents: number,
    existingSales: Record<string, unknown>[],
    submitKey?: string,
  ) => {
    ok: boolean;
    error?: string;
    totalCents?: number;
    costTotalCents?: number;
  };
  recordSaleOnState: (
    st: {
      products: Record<string, unknown>[];
      sales: Record<string, unknown>[];
      restocks: Record<string, unknown>[];
    },
    input: Record<string, unknown>,
  ) => {
    ok: boolean;
    error?: string;
    sale?: Record<string, unknown>;
    state: {
      products: Record<string, unknown>[];
      sales: Record<string, unknown>[];
      restocks: Record<string, unknown>[];
    };
  };
  rollbackSaleOnState: (
    st: {
      products: Record<string, unknown>[];
      sales: Record<string, unknown>[];
      restocks: Record<string, unknown>[];
    },
    saleId: string,
  ) => {
    ok: boolean;
    restoredQty?: number;
    state: {
      products: Record<string, unknown>[];
      sales: Record<string, unknown>[];
      restocks: Record<string, unknown>[];
    };
  };
  recordRestockOnState: (
    st: {
      products: Record<string, unknown>[];
      sales: Record<string, unknown>[];
      restocks: Record<string, unknown>[];
    },
    input: Record<string, unknown>,
  ) => {
    ok: boolean;
    error?: string;
    state: {
      products: Record<string, unknown>[];
      sales: Record<string, unknown>[];
      restocks: Record<string, unknown>[];
    };
  };
  getLowStockProducts: (
    products: Record<string, unknown>[],
  ) => Record<string, unknown>[];
  computeSummary: (
    st: {
      products: Record<string, unknown>[];
      sales: Record<string, unknown>[];
      restocks: Record<string, unknown>[];
    },
    refToday?: string,
  ) => {
    productCount: number;
    lowStockCount: number;
    outOfStockCount: number;
    todayRevenueCents: number;
    todaySalesCount: number;
    monthRevenueCents: number;
    monthProfitCents: number;
    hasProfitData: boolean;
    totalStockValueCents: number;
  };
  computeTopProducts: (
    sales: Record<string, unknown>[],
    limit?: number,
  ) => Array<{
    productId: string;
    name: string;
    qty: number;
    revenueCents: number;
  }>;
  computeMonthlyTrend: (
    sales: Record<string, unknown>[],
    refToday?: string,
  ) => Array<{ month: string; revenueCents: number }>;
}

function loadVmGlobal<T>(appJs: string, globalName: string): T {
  const noop = () => undefined;
  const makeEl = (): Record<string, unknown> => ({
    hidden: false,
    textContent: "",
    innerHTML: "",
    className: "",
    value: "",
    disabled: false,
    selectionStart: 0,
    classList: { toggle: noop },
    addEventListener: noop,
    removeEventListener: noop,
    querySelector: () => makeEl(),
    querySelectorAll: () => [],
    setAttribute: noop,
    getAttribute: () => "today",
    focus: noop,
    setSelectionRange: noop,
    appendChild: noop,
    remove: noop,
    click: noop,
  });
  const store = new Map<string, string>();
  const fakeWindow: Record<string, unknown> = {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, String(v));
      },
    },
  };
  const fakeDocument = {
    getElementById: () => makeEl(),
    querySelectorAll: () => [],
    addEventListener: noop,
    createElement: () => makeEl(),
    body: makeEl(),
  };
  const sandbox = {
    window: fakeWindow,
    document: fakeDocument,
    setTimeout: () => 1,
    clearTimeout: noop,
    URL: { createObjectURL: () => "blob:test", revokeObjectURL: noop },
    Blob: class {},
  };
  vm.createContext(sandbox);
  vm.runInContext(appJs, sandbox, { filename: `${globalName}.js` });
  const exposed = fakeWindow[globalName] as T | undefined;
  if (!exposed) throw new Error(`missing global ${globalName}`);
  return exposed;
}

describe("多领域启发式方案与澄清路由", () => {
  it("准确区分小店、个人事务、工作室三大普通用户场景且无误路由", () => {
    expect(isSmallShopIntent(SHOP_PROMPT)).toBe(true);
    expect(isStudioManagerIntent(SHOP_PROMPT)).toBe(false);

    expect(isPersonalTasksIntent(TASKS_PROMPT)).toBe(true);
    expect(isSmallShopIntent(TASKS_PROMPT)).toBe(false);

    expect(isStudioManagerIntent(STUDIO_PROMPT)).toBe(true);
    expect(isSmallShopIntent(STUDIO_PROMPT)).toBe(false);
    expect(isPersonalTasksIntent(STUDIO_PROMPT)).toBe(false);
  });

  it("scheme-draft 为小店与个人事务生成白话模块、决策与验收且跳过企业级冲突", () => {
    expect(isEffectiveBusinessInput(SHOP_PROMPT)).toBe(true);
    const shopScheme = rebuildSchemeFromCorpus(null, SHOP_PROMPT);
    expect(shopScheme.title).toContain("小型商家库存与销售管理");
    expect(shopScheme.modules).toContain("商品与库存");
    expect(shopScheme.modules).toContain("销售记账");
    expect(shopScheme.conflicts.some((c) => c.id === "cf_phase")).toBe(false);
    expect((shopScheme.acceptance ?? []).length).toBeGreaterThanOrEqual(4);
    expect(shopScheme.demoReady).toBe(true);

    expect(isEffectiveBusinessInput(TASKS_PROMPT)).toBe(true);
    const tasksScheme = rebuildSchemeFromCorpus(null, TASKS_PROMPT);
    expect(tasksScheme.title).toContain("个人事务与提醒管理");
    expect(tasksScheme.modules).toContain("今日待办与分类");
    expect(tasksScheme.modules).toContain("到期与重复提醒");
    expect(tasksScheme.modules).toContain("等待回复跟踪");
    expect(tasksScheme.conflicts.some((c) => c.id === "cf_phase")).toBe(false);
    expect((tasksScheme.acceptance ?? []).length).toBeGreaterThanOrEqual(4);
    expect(tasksScheme.demoReady).toBe(true);
  });

  it("DemoChatAdapter 对小店与个人事务均诚实声明未连接 AI 模型并给出领域白话问题", async () => {
    const adapter = new DemoChatAdapter(0);
    const runPrompt = async (prompt: string, historyLen = 0) => {
      let text = "";
      const history = Array.from({ length: historyLen }, (_, idx) => ({
        role: (idx % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
        text: idx === 0 ? SHOP_PROMPT : "clarify",
      }));
      for await (const ev of adapter.run({
        prompt,
        cwd: process.cwd(),
        nativeSessionId: null,
        history,
        signal: new AbortController().signal,
      })) {
        if (ev.kind === "delta") text += ev.text;
      }
      return text;
    };

    const shopReply = await runPrompt(SHOP_PROMPT);
    expect(shopReply).toContain("未连接 AI 模型");
    expect(shopReply).toContain("库存");

    const tasksReply = await runPrompt(TASKS_PROMPT);
    expect(tasksReply).toContain("未连接 AI 模型");
    expect(tasksReply).toContain("定期提醒");

    const multiTurn = await runPrompt("需要进货价算毛利，手机和电脑都用", 2);
    expect(multiTurn).toContain("未连接 AI 模型");
    expect(multiTurn.length).toBeGreaterThan(20);
  });
});

describe("个人事务与小店原型安全性与业务计算不变量", () => {
  it("两个新原型均满足严格 CSP（零内联 style=）、零外网、零 alert/confirm、XSS 转义与体积上限", () => {
    const cases = [
      buildDemoFromRequirements(`# 待办\n${TASKS_PROMPT}`),
      buildDemoFromRequirements(`# 小店\n${SHOP_PROMPT}`),
      buildPersonalTasksDemo(`<script>alert(1)</script>`),
      buildSmallShopDemo(`<img src=x onerror=alert(1)>`),
    ];
    for (const demo of cases) {
      for (const asset of demo.assets) {
        expect(byteLengthOf(asset.content)).toBeLessThanOrEqual(
          MAX_DEMO_FILE_BYTES,
        );
        if (asset.path.endsWith(".html") || asset.path.endsWith(".js")) {
          expect(asset.content).not.toMatch(/\bstyle\s*=/i);
          expect(asset.content).not.toMatch(/https?:\/\//i);
          expect(asset.content).not.toMatch(
            /\b(fetch|XMLHttpRequest|WebSocket)\s*\(/,
          );
          expect(asset.content).not.toMatch(
            /window\.(alert|confirm|prompt)\s*\(/,
          );
        }
      }
    }
    const xssTasks = cases[2]!.assets.find(
      (a) => a.path === "index.html",
    )!.content;
    expect(xssTasks).not.toContain("<script>alert(1)</script>");
    expect(xssTasks).toContain("&lt;script&gt;");

    const xssShop = cases[3]!.assets.find(
      (a) => a.path === "index.html",
    )!.content;
    expect(xssShop).not.toContain("<img src=x");
    expect(xssShop).toContain("&lt;img src=x");
  });

  it("真实执行 personal-tasks app.js：逾期、等待回复、重复自动推进与月末钳制、筛选", () => {
    const demo = buildPersonalTasksDemo("待办");
    const calc = loadVmGlobal<TasksCalc>(
      demo.assets.find((a) => a.path === "app.js")!.content,
      "__TASKS_CALC__",
    );

    expect(calc.nextDueDate("2026-12-30", "daily")).toBe("2026-12-31");
    expect(calc.nextDueDate("2026-12-30", "weekly")).toBe("2027-01-06");
    expect(calc.nextDueDate("2026-01-31", "monthly")).toBe("2026-02-28");

    const tasks = [
      {
        id: "t1",
        title: "回复物业",
        category: "生活",
        dueDate: "2026-12-28",
        status: "todo",
        recurrence: "none",
        completedCount: 0,
      },
      {
        id: "t2",
        title: "核对周报",
        category: "工作",
        dueDate: "2026-12-30",
        status: "todo",
        recurrence: "weekly",
        completedCount: 2,
      },
      {
        id: "t3",
        title: "等张总回复合同",
        category: "工作",
        dueDate: "2026-12-31",
        status: "waiting",
        waitingOn: "张总",
        recurrence: "none",
        completedCount: 0,
      },
      {
        id: "t4",
        title: "买牛奶",
        category: "采购",
        dueDate: "2026-12-29",
        status: "done",
        recurrence: "none",
        completedCount: 1,
      },
    ];

    expect(calc.isOverdue(tasks[0]!, "2026-12-30")).toBe(true);
    expect(calc.isOverdue(tasks[3]!, "2026-12-30")).toBe(false);

    const sum = calc.computeSummary(tasks, "2026-12-30");
    expect(sum.overdue).toBe(1);
    expect(sum.dueToday).toBe(1);
    expect(sum.waiting).toBe(1);
    expect(sum.done).toBe(1);
    expect(sum.recurring).toBe(1);
    expect(sum.completedRuns).toBe(3);

    const advanced = calc.applyCompleteTask(tasks[1]!, "2026-12-30");
    expect(advanced["status"]).toBe("todo");
    expect(advanced["dueDate"]).toBe("2027-01-06");
    expect(advanced["completedCount"]).toBe(3);

    const filtered = calc.filterTasks(tasks, {
      query: "张总",
      status: "waiting",
      today: "2026-12-30",
    });
    expect(filtered).toHaveLength(1);
    expect(filtered[0]?.["id"]).toBe("t3");
  });

  it("真实执行 small-shop app.js：整数分精度、拦截零库存/超卖/重复、扣库存、撤销回滚、补货、毛利与6月趋势", () => {
    const demo = buildSmallShopDemo("小店");
    const calc = loadVmGlobal<ShopCalc>(
      demo.assets.find((a) => a.path === "app.js")!.content,
      "__SHOP_CALC__",
    );

    expect(calc.parseYuanToCents("12.90")).toBe(1290);
    expect(Number.isNaN(calc.parseYuanToCents("12.345"))).toBe(true);

    let st: {
      products: Record<string, unknown>[];
      sales: Record<string, unknown>[];
      restocks: Record<string, unknown>[];
    } = {
      products: [
        {
          id: "p1",
          name: "矿泉水",
          unit: "瓶",
          sellPriceCents: 250,
          costPriceCents: 130,
          stock: 5,
          lowStockThreshold: 3,
        },
        {
          id: "p2",
          name: "抽纸",
          unit: "提",
          sellPriceCents: 1200,
          costPriceCents: 800,
          stock: 0,
          lowStockThreshold: 4,
        },
      ],
      sales: [] as Record<string, unknown>[],
      restocks: [] as Record<string, unknown>[],
    };

    // 拦截零库存、超卖、非法数量
    expect(calc.validateSale(st.products[1]!, 1, 1200, st.sales).ok).toBe(
      false,
    );
    expect(calc.validateSale(st.products[0]!, 6, 250, st.sales).ok).toBe(false);
    expect(calc.validateSale(st.products[0]!, 0, 250, st.sales).ok).toBe(false);
    expect(calc.validateSale(st.products[0]!, 1.5, 250, st.sales).ok).toBe(
      false,
    );

    // 正常销售 3 瓶 → 库存剩 2（触发低库存提醒），重复提交键被拦
    const s1 = calc.recordSaleOnState(st, {
      id: "sale-1",
      productId: "p1",
      qty: 3,
      unitPriceCents: 250,
      saleDate: "2026-12-30",
      submitKey: "dup-key-1",
    });
    expect(s1.ok).toBe(true);
    st = s1.state;
    expect(st.products.find((p) => p.id === "p1")?.["stock"]).toBe(2);
    expect(calc.getLowStockProducts(st.products).map((p) => p.id)).toEqual([
      "p1",
      "p2",
    ]);

    const dup = calc.recordSaleOnState(st, {
      id: "sale-dup",
      productId: "p1",
      qty: 1,
      unitPriceCents: 250,
      saleDate: "2026-12-30",
      submitKey: "dup-key-1",
    });
    expect(dup.ok).toBe(false);

    // 汇总：营收 750 分，毛利 (250-130)*3 = 360 分
    const sum = calc.computeSummary(st, "2026-12-30");
    expect(sum.todayRevenueCents).toBe(750);
    expect(sum.monthRevenueCents).toBe(750);
    expect(sum.monthProfitCents).toBe(360);
    expect(sum.lowStockCount).toBe(2);
    expect(sum.outOfStockCount).toBe(1);

    const top = calc.computeTopProducts(st.sales, 5);
    expect(top[0]?.name).toBe("矿泉水");
    expect(top[0]?.revenueCents).toBe(750);

    const trend = calc.computeMonthlyTrend(st.sales, "2026-12-30");
    expect(trend).toHaveLength(6);
    expect(trend[5]?.month).toBe("2026-12");
    expect(trend[5]?.revenueCents).toBe(750);

    // 撤销销售记录 → 库存精确回滚回 5 瓶
    const rb = calc.rollbackSaleOnState(st, "sale-1");
    expect(rb.ok).toBe(true);
    expect(rb.restoredQty).toBe(3);
    st = rb.state;
    expect(st.products.find((p) => p.id === "p1")?.["stock"]).toBe(5);
    expect(st.sales).toHaveLength(0);

    // 补货抽纸 10 提 → 库存变成 10
    const rs = calc.recordRestockOnState(st, {
      id: "rs-1",
      productId: "p2",
      qty: 10,
      unitCostCents: 750,
      restockDate: "2026-12-30",
    });
    expect(rs.ok).toBe(true);
    st = rs.state;
    expect(st.products.find((p) => p.id === "p2")?.["stock"]).toBe(10);
    expect(st.products.find((p) => p.id === "p2")?.["costPriceCents"]).toBe(
      750,
    );
  });
});

describe("Daemon 多领域端到端路由集成", () => {
  let repo: string | null = null;
  let daemon: StagentDaemon | null = null;

  afterEach(async () => {
    if (daemon?.isRunning) await daemon.stop();
    daemon = null;
    if (repo) safeRmSync(repo);
    repo = null;
  });

  // 每次 boot 用独立端口段：Windows 上 fetch(undici) 会复用上一个用例已关闭 daemon 的
  // keep-alive 连接（同 host:port），导致下一个用例 ECONNRESET。
  // Reserve the full block in test-port-map; each boot consumes one 8-port slot.
  const MULTI_DOMAIN_TEST_PORT_RESERVATION = {
    startPort: 3876,
    endPort: 3891,
  } as const;
  let bootIndex = 0;
  const boot = async (prefix: string) => {
    repo = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    git(repo, ["init", "-q", "-b", "main"]);
    git(repo, ["config", "user.email", "t@example.com"]);
    git(repo, ["config", "user.name", "T"]);
    fs.writeFileSync(path.join(repo, "README.md"), "# app\n");
    git(repo, ["add", "."]);
    git(repo, ["commit", "-q", "-m", "init"]);

    daemon = createDaemon({
      repoRoot: repo,
      // 3670–3685 与 pick-folder / contract-api 重叠（test-port-map），改到空闲段
      startPort:
        MULTI_DOMAIN_TEST_PORT_RESERVATION.startPort + (bootIndex % 2) * 8,
      endPort:
        MULTI_DOMAIN_TEST_PORT_RESERVATION.startPort +
        (bootIndex++ % 2) * 8 +
        7,
      enableCrashRecovery: false,
    });
    const info = await daemon.start();
    const base = `http://127.0.0.1:${info.port}`;
    const headers = {
      authorization: `Bearer ${daemon.getSessionToken()}`,
      "content-type": "application/json",
    };
    return { base, headers };
  };

  it("个人事务需求走 journey -> prototype 生成待办应用", async () => {
    const { base, headers } = await boot("stagent-tasks-proto-");
    const jRes = await fetch(`${base}/api/supervisor/journey`, {
      method: "POST",
      headers,
      body: JSON.stringify({ message: TASKS_PROMPT }),
    });
    expect(jRes.status).toBe(200);

    const pRes = await fetch(`${base}/api/supervisor/prototype`, {
      method: "POST",
      headers,
      body: JSON.stringify({ action: "create", title: "日常待办" }),
    });
    expect(pRes.status).toBe(200);
    const pBody = (await pRes.json()) as {
      preview_url: string | null;
      preview_status: string;
    };
    expect(pBody.preview_status).toBe("RUNNING");
    const html = await (await fetch(pBody.preview_url!)).text();
    expect(html).toContain("日程与待办");
    expect(html).toContain("等待回复");
    expect(html).toContain("重复提醒");
  });

  it("小型商家需求走 journey -> prototype 生成小店经营管家", async () => {
    const { base, headers } = await boot("stagent-shop-proto-");
    const jRes = await fetch(`${base}/api/supervisor/journey`, {
      method: "POST",
      headers,
      body: JSON.stringify({ message: SHOP_PROMPT }),
    });
    expect(jRes.status).toBe(200);

    const pRes = await fetch(`${base}/api/supervisor/prototype`, {
      method: "POST",
      headers,
      body: JSON.stringify({ action: "create", title: "街角小店" }),
    });
    expect(pRes.status).toBe(200);
    const pBody = (await pRes.json()) as {
      preview_url: string | null;
      preview_status: string;
    };
    expect(pBody.preview_status).toBe("RUNNING");
    const html = await (await fetch(pBody.preview_url!)).text();
    expect(html).toContain("小店经营管家");
    expect(html).toContain("商品与库存");
    expect(html).toContain("进货补货");
    expect(html).toContain("销售记账");
  });
});
