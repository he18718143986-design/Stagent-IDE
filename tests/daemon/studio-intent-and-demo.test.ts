import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { afterEach, describe, expect, it } from "vitest";
import {
  formatSchemeAsIntent,
  isEffectiveBusinessInput,
  rebuildSchemeFromCorpus,
} from "../../src/lib/journey/scheme-draft";
import { DemoChatAdapter } from "../../daemon/chat/demo-adapter";
import {
  buildDemoFromRequirements,
  buildStudioManagerDemo,
  isStudioManagerIntent,
} from "../../daemon/supervisor/demo/demo-generator";
import {
  MAX_DEMO_FILE_BYTES,
  byteLengthOf,
} from "../../daemon/supervisor/demo/types";
import { createDaemon, type StagentDaemon } from "../../daemon/server";
import { git } from "../helpers/git";
import { safeRmSync } from "../helpers/tmp";

const STUDIO_USER_PROMPT =
  "我现在有一个小工作室，每天会有客户来找我做东西，有些客户会先付定金，有些是做好以后才付款。我现在用微信和 Excel 记这些事情，经常忘记谁还没付款，也不知道这个月到底赚了多少钱。我想做个简单的东西，最好打开就能用，帮我把这些事情管起来。";

interface StudioCalc {
  toCents: (raw: unknown) => number;
  fmtMoney: (cents: number) => string;
  calcOrderFinance: (
    order: Record<string, unknown>,
    payments: Record<string, unknown>[],
  ) => {
    totalCents: number;
    depositCents: number;
    additionalCents: number;
    paidCents: number;
    unpaidCents: number;
    payStatus: string;
    payments: Record<string, unknown>[];
  };
  computeSummary: (
    data: {
      customers: Record<string, unknown>[];
      orders: Record<string, unknown>[];
      payments: Record<string, unknown>[];
    },
    today?: string,
  ) => {
    customerCount: number;
    activeOrderCount: number;
    pendingOrderCount: number;
    totalUnpaidCents: number;
    monthActualCents: number;
    monthOrderCents: number;
    totalActualCents: number;
    statusCounts: Record<string, number>;
    ranking: Array<{
      customer: { id: string; name: string };
      orderCount: number;
      paidCents: number;
      unpaidCents: number;
    }>;
    actionItems: Array<{ order: { id: string }; overdue: boolean }>;
    trend: Array<{ key: string; label: string; cents: number }>;
  };
  validatePayment: (
    order: Record<string, unknown> | null,
    payments: Record<string, unknown>[],
    rawAmountCents: number,
  ) => string | null;
}

/** 在隔离 VM 中加载真实生成的 app.js 并返回挂钩 __STUDIO_CALC__ */
function loadGeneratedStudioCalc(): StudioCalc {
  const demo = buildStudioManagerDemo("工作室经营管理");
  const appJs = demo.assets.find((a) => a.path === "app.js")!.content;

  const noop = () => undefined;
  const makeEl = (): Record<string, unknown> => ({
    hidden: false,
    textContent: "",
    innerHTML: "",
    className: "",
    value: "",
    classList: { toggle: noop },
    addEventListener: noop,
    removeEventListener: noop,
    querySelector: () => makeEl(),
    querySelectorAll: () => [],
    setAttribute: noop,
    getAttribute: () => "dashboard",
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
  vm.runInContext(appJs, sandbox, { filename: "studio-manager-app.js" });

  const calc = fakeWindow["__STUDIO_CALC__"] as StudioCalc | undefined;
  if (!calc) throw new Error("generated app.js did not expose __STUDIO_CALC__");
  return calc;
}

describe("模糊工作室需求理解与白话方案生成", () => {
  it("将原始口语需求识别为业务输入并生成合理的 Studio Manager 方案", () => {
    expect(isEffectiveBusinessInput(STUDIO_USER_PROMPT)).toBe(true);
    const scheme = rebuildSchemeFromCorpus(null, STUDIO_USER_PROMPT);

    expect(scheme.title).toBe("工作室经营管理系统（Studio Manager）");
    expect(scheme.modules).toContain("工作台");
    expect(scheme.modules).toContain("客户管理");
    expect(scheme.modules).toContain("订单管理");
    expect(scheme.modules).toContain("收款与定金尾款");
    expect(scheme.modules).toContain("经营统计");
    expect(scheme.modules).not.toContain("桌面端壳");
    expect(scheme.modules).not.toContain("核心业务模块");

    // 决策项使用普通人白话，不含「真实业务库」「最终用户（自己点）」等开发术语
    const labels = scheme.decisions.map((d) => d.label).join(" ");
    const recs = scheme.decisions.map((d) => d.recommended).join(" ");
    expect(labels).toContain("分几次付款");
    expect(labels).toContain("以前做过什么");
    expect(labels).toContain("电脑还是手机");
    expect(recs).not.toContain("真实业务库");
    expect(recs).not.toContain("最终用户（自己点）");

    // 自动带出核心验收标准（含收款数学不变量与持久化）
    expect((scheme.acceptance ?? []).length).toBeGreaterThanOrEqual(4);
    const accText = (scheme.acceptance ?? []).map((a) => a.text).join(" ");
    expect(accText).toContain("未收款");
    expect(accText).toContain("超额收款");
    expect(accText).toContain("刷新页面");

    const intent = formatSchemeAsIntent(scheme);
    expect(intent).toContain("工作室经营管理系统");
    expect(scheme.demoReady).toBe(true);
  });

  it("不破坏原有企业看板场景的模块提取", () => {
    const scheme = rebuildSchemeFromCorpus(
      null,
      "工程进度管控，财务数据匹配，进度预警，财务预算预警，月度报表。",
    );
    expect(scheme.modules).toContain("工程进度管控");
    expect(scheme.modules).toContain("财务数据与预算");
    expect(scheme.modules).toContain("预警中心");
    expect(scheme.modules).toContain("月度报表");
    expect(scheme.modules).not.toContain("收款与定金尾款");
  });
});

describe("DemoChatAdapter 诚实澄清", () => {
  it("首轮面对工作室模糊需求明确声明未连接 AI 模型并给出 4 个白话问题", async () => {
    const adapter = new DemoChatAdapter(0);
    const controller = new AbortController();
    let text = "";
    for await (const ev of adapter.run({
      prompt: STUDIO_USER_PROMPT,
      cwd: process.cwd(),
      nativeSessionId: null,
      history: [],
      signal: controller.signal,
    })) {
      if (ev.kind === "delta") text += ev.text;
    }
    expect(text).toContain("未连接 AI 模型");
    expect(text).toContain("不会假装");
    expect(text).toContain("以前做过什么");
    expect(text).toContain("分几次付款");
    expect(text).toContain("电脑还是手机");
    expect(text).toContain("生成 Demo");
  });
});

describe("Studio Manager 原型安全性与严格收款账务不变量", () => {
  it("buildDemoFromRequirements 与安全约束：体积合规、无外网请求、无 alert/confirm、转义标题", () => {
    expect(isStudioManagerIntent(STUDIO_USER_PROMPT)).toBe(true);
    const demo = buildDemoFromRequirements(`# 工作室\n${STUDIO_USER_PROMPT}`);
    expect(demo.assets.map((a) => a.path)).toEqual([
      "index.html",
      "styles.css",
      "app.js",
      "meta.json",
    ]);
    for (const asset of demo.assets) {
      expect(byteLengthOf(asset.content)).toBeLessThanOrEqual(
        MAX_DEMO_FILE_BYTES,
      );
    }
    const html = demo.assets.find((a) => a.path === "index.html")!.content;
    const js = demo.assets.find((a) => a.path === "app.js")!.content;
    expect(html).not.toMatch(/https?:\/\//i);
    expect(html).not.toMatch(/\bstyle\s*=/i);
    expect(js).not.toMatch(/\bstyle\s*=/i);
    expect(js).not.toMatch(/\b(fetch|XMLHttpRequest|WebSocket)\s*\(/);
    expect(js).not.toMatch(/window\.(alert|confirm|prompt)\s*\(/);

    const xssDemo = buildStudioManagerDemo(`<img src=x onerror=alert(1)>`);
    const xssHtml = xssDemo.assets.find(
      (a) => a.path === "index.html",
    )!.content;
    expect(xssHtml).not.toContain("<img src=x");
    expect(xssHtml).toContain("&lt;img src=x");
  });

  it("真实执行 app.js 账务计算：空数据、零金额、定金+追加+尾款、超额拦截、去重、取消单、月统计", () => {
    const calc = loadGeneratedStudioCalc();

    // 浮点精度
    expect(calc.toCents("100.10") + calc.toCents("200.20")).toBe(30030);
    expect(calc.fmtMoney(30030)).toBe("¥300.30");
    expect(Number.isNaN(calc.toCents("abc"))).toBe(true);

    // 空数据
    const empty = calc.computeSummary(
      { customers: [], orders: [], payments: [] },
      "2026-12-30",
    );
    expect(empty.customerCount).toBe(0);
    expect(empty.activeOrderCount).toBe(0);
    expect(empty.monthActualCents).toBe(0);
    expect(empty.totalUnpaidCents).toBe(0);

    const customers = [
      { id: "c1", name: "林晓雨" },
      { id: "c2", name: "陈志远" },
    ];
    const orders = [
      {
        id: "o1",
        customerId: "c1",
        title: "包装设计",
        amountCents: 300000,
        createdDate: "2026-12-02",
        dueDate: "2026-12-10", // 已逾期
        status: "in_progress",
      },
      {
        id: "o2",
        customerId: "c2",
        title: "未付款海报",
        amountCents: 200000,
        createdDate: "2026-12-05",
        dueDate: "2027-01-10",
        status: "pending",
      },
      {
        id: "o3",
        customerId: "c2",
        title: "免费返修单",
        amountCents: 0,
        createdDate: "2026-12-08",
        dueDate: "2026-12-20",
        status: "completed",
      },
      {
        id: "o4",
        customerId: "c1",
        title: "已取消订单",
        amountCents: 500000,
        createdDate: "2026-12-09",
        dueDate: "2026-12-25",
        status: "cancelled",
      },
    ];
    const payments = [
      {
        id: "p1",
        orderId: "o1",
        amountCents: 100000,
        kind: "deposit",
        date: "2026-11-28",
      },
      // 故意重复写入同一笔 p1，验证绝不重复计算
      {
        id: "p1",
        orderId: "o1",
        amountCents: 100000,
        kind: "deposit",
        date: "2026-11-28",
      },
      {
        id: "p2",
        orderId: "o1",
        amountCents: 80000,
        kind: "installment",
        date: "2026-12-12",
      },
    ];

    // 订单 o1：总额 3000，定金 1000，追加 800，已收 1800，未收 1200
    const fin1 = calc.calcOrderFinance(orders[0]!, payments);
    expect(fin1.totalCents).toBe(300000);
    expect(fin1.depositCents).toBe(100000);
    expect(fin1.additionalCents).toBe(80000);
    expect(fin1.paidCents).toBe(180000);
    expect(fin1.unpaidCents).toBe(120000);
    expect(fin1.payStatus).toBe("partial");

    // 校验拦截：超额付款、<=0、零元单、已取消单
    expect(calc.validatePayment(orders[0]!, payments, 120001)).toContain(
      "最多还可以收 ¥1,200.00",
    );
    expect(calc.validatePayment(orders[0]!, payments, 0)).toContain("大于 0");
    expect(calc.validatePayment(orders[2]!, payments, 100)).toContain(
      "无需记录收款",
    );
    expect(calc.validatePayment(orders[3]!, payments, 100)).toContain("已取消");
    expect(calc.validatePayment(orders[0]!, payments, 120000)).toBeNull();

    // 汇总：本月实收只计 p2 (800)，不计上月定金 p1，不计未收款 o2，不计取消单 o4！
    const sum = calc.computeSummary(
      { customers, orders, payments },
      "2026-12-30",
    );
    expect(sum.customerCount).toBe(2);
    expect(sum.activeOrderCount).toBe(3);
    expect(sum.pendingOrderCount).toBe(2);
    expect(sum.monthActualCents).toBe(80000);
    expect(sum.totalActualCents).toBe(180000);
    expect(sum.monthOrderCents).toBe(500000); // o1(3000) + o2(2000) + o3(0)，不含已取消 o4
    expect(sum.totalUnpaidCents).toBe(320000); // o1未收(1200) + o2未收(2000)
    expect(sum.statusCounts).toEqual({
      pending: 1,
      in_progress: 1,
      completed: 1,
      cancelled: 1,
    });
    expect(sum.ranking[0]?.customer.id).toBe("c1");
    expect(sum.ranking[0]?.paidCents).toBe(180000);
    expect(sum.actionItems[0]?.order.id).toBe("o1");
    expect(sum.actionItems[0]?.overdue).toBe(true);
    expect(sum.trend.find((t) => t.key === "2026-11")?.cents).toBe(100000);
    expect(sum.trend.find((t) => t.key === "2026-12")?.cents).toBe(80000);

    // 补齐尾款后变成 paid，重复再收被拦
    const paidAll = [
      ...payments,
      {
        id: "p3",
        orderId: "o1",
        amountCents: 120000,
        kind: "final",
        date: "2026-12-29",
      },
    ];
    expect(calc.calcOrderFinance(orders[0]!, paidAll).payStatus).toBe("paid");
    expect(calc.validatePayment(orders[0]!, paidAll, 1)).toContain("收齐全款");
  });
});

describe("Daemon 原型端到端路由集成", () => {
  let repo: string | null = null;
  let daemon: StagentDaemon | null = null;

  afterEach(async () => {
    if (daemon?.isRunning) await daemon.stop();
    daemon = null;
    if (repo) safeRmSync(repo);
    repo = null;
  });

  it("根据 requirements.md 自动生成 Studio Manager 交互原型而非占位单输入框", async () => {
    repo = fs.mkdtempSync(path.join(os.tmpdir(), "stagent-studio-proto-"));
    git(repo, ["init", "-q", "-b", "main"]);
    git(repo, ["config", "user.email", "t@example.com"]);
    git(repo, ["config", "user.name", "T"]);
    fs.writeFileSync(path.join(repo, "README.md"), "# studio\n");
    git(repo, ["add", "."]);
    git(repo, ["commit", "-q", "-m", "init"]);

    daemon = createDaemon({
      repoRoot: repo,
      startPort: 3656,
      endPort: 3665,
      enableCrashRecovery: false,
    });
    const info = await daemon.start();
    const base = `http://127.0.0.1:${info.port}`;
    const headers = {
      authorization: `Bearer ${daemon.getSessionToken()}`,
      "content-type": "application/json",
    };

    const jRes = await fetch(`${base}/api/supervisor/journey`, {
      method: "POST",
      headers,
      body: JSON.stringify({ message: STUDIO_USER_PROMPT }),
    });
    expect(jRes.status).toBe(200);

    const pRes = await fetch(`${base}/api/supervisor/prototype`, {
      method: "POST",
      headers,
      body: JSON.stringify({ action: "create", title: "我的工作室" }),
    });
    expect(pRes.status).toBe(200);
    const pBody = (await pRes.json()) as {
      prototype_id: string;
      preview_url: string | null;
      preview_status: string;
    };
    expect(pBody.preview_status).toBe("RUNNING");
    expect(pBody.preview_url).toBeTruthy();

    const metaPath = path.join(
      repo,
      ".stagent",
      "prototypes",
      pBody.prototype_id,
      "meta.json",
    );
    const meta = JSON.parse(fs.readFileSync(metaPath, "utf8")) as {
      kind: string;
    };
    expect(meta.kind).toBe("studio-manager-prototype");

    const html = await (await fetch(pBody.preview_url!)).text();
    expect(html).toContain("Studio Manager");
    expect(html).toContain("客户管理");
    expect(html).toContain("订单管理");
    expect(html).toContain("收款记录");
    expect(html).toContain("经营统计");
  });
});
