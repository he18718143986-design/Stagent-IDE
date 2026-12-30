import type { ChatAdapterInfo } from "../../src/lib/chat-events";
import type { AdapterEvent, AdapterRunInput, ChatAdapter } from "./types";

/**
 * 练习沙箱（可选）：本地规则回复、不花钱、不改项目。
 * 明确告知未连接真实模型，避免假装在写代码；若用户描述了工作室/客户/收款等
 * 常见经营需求，会用大白话整理理解与 4 个澄清问题。
 */
function isShopNeed(text: string): boolean {
  return /小店|商店|门店|补货|库存|进货|卖出去|卖得好|商品|零售|货品|热销/.test(
    text,
  );
}

function isPersonalTasksNeed(text: string): boolean {
  if (isStudioNeed(text) || isShopNeed(text)) return false;
  return /事情|待办|任务|提醒|截止日期|等.{0,4}回复|安排|日程|清单/.test(text);
}

function isStudioNeed(text: string): boolean {
  if (isShopNeed(text)) return false;
  return /工作室|客户|定金|尾款|付款|收款|订单|微信|excel|赚了多少/i.test(text);
}

function buildSandboxReply(prompt: string, priorUserTurns: number): string {
  if (isShopNeed(prompt) && priorUserTurns === 0) {
    return [
      "（提示：当前是本地练习沙箱，未连接 AI 模型，我不会假装在替你自动写正式代码。）",
      "",
      "我已经把你的小店想法整理成 4 件最实用的事：",
      "1. 商品和库存集中管，进货加库存、卖出自动扣库存，绝不乱账。",
      "2. 每个商品可设低库存提醒线，快卖完自动进入「补货清单」。",
      "3. 销售时防止超库存乱卖和重复提交，删错单还能自动回滚库存。",
      "4. 一打开就能看到今天卖了多少钱、哪些商品最畅销。",
      "",
      "动工前想先确认 3 个小问题（不回答也没关系，我会先按保守默认来）：",
      "- 要不要同时记录进价，方便大致看毛利？（默认：选填进价，不填也能用）",
      "- 一个商品卖完或库存不足时，要直接拦住还是只提醒？（默认：直接拦住超库存销售）",
      "- 平时主要用电脑还是手机看库存？（默认：电脑和手机浏览器都能打开就用）",
      "",
      "下一步：可以在左侧「方案工作台」点「生成 Demo」直接试用小店库存销售原型；如需真实模型写完整工程代码，请先到左下角「设置」配置模型钥匙。",
    ].join("\n");
  }
  if (isPersonalTasksNeed(prompt) && priorUserTurns === 0) {
    return [
      "（提示：当前是本地练习沙箱，未连接 AI 模型，我不会假装在替你自动写正式代码。）",
      "",
      "我已经把你的个人事务需求整理成 4 件最清楚的事：",
      "1. 打开首页立刻看到今天要做的事、已逾期事项和「等别人回复」的跟进项。",
      "2. 支持设置截止日期和定期提醒（每天 / 每周 / 每月），不怕漏掉重要事项。",
      "3. 事项支持「待办 / 等回复 / 已完成」状态切换、分类和关键词搜索。",
      "4. 数据自动保存在本机浏览器，刷新页面不会丢。",
      "",
      "动工前想先确认 3 个小问题（不回答也没关系，我会先按保守默认来）：",
      "- 要不要单独把「等别人回复」的事项标出来提醒跟进？（默认：单独分组并显示在首页）",
      "- 定期事项勾选完成后，要不要自动顺延生成下一次的日期？（默认：自动顺延）",
      "- 平时主要在手机还是电脑上安排事情？（默认：手机和电脑浏览器都能顺畅用）",
      "",
      "下一步：可以在左侧「方案工作台」点「生成 Demo」直接试用个人事务管理原型；如需真实模型写完整工程代码，请先到左下角「设置」配置模型钥匙。",
    ].join("\n");
  }
  if (isStudioNeed(prompt) && priorUserTurns === 0) {
    return [
      "（提示：当前是本地练习沙箱，未连接 AI 模型，我不会假装在替你自动写正式代码。）",
      "",
      "不过我已经先把你的想法整理成普通人看得懂的几件事：",
      "1. 客户资料不再散落在微信里，能记联系方式和备注。",
      "2. 每个订单单独管理（待确认 / 进行中 / 已完成 / 已取消）。",
      "3. 严格区分定金、追加付款、尾款和还没收回来的钱，不会重复算。",
      "4. 一打开工作台就知道待收款金额、本月实际收款和待处理事项。",
      "",
      "动工前想先和你确认 4 个小问题（不回答也没关系，我会先按保守默认来）：",
      "- 每个客户要不要能看到以前做过什么、一共花了多少钱？（默认：要）",
      "- 一个订单会不会分几次付款，比如先收定金再补尾款？（默认：支持多次收款）",
      "- 你希望一打开就能看到还有哪些钱没收回来吗？（默认：放首页最显眼处）",
      "- 你平时主要用电脑还是手机？（默认：电脑和手机浏览器都能打开就用）",
      "",
      "下一步：你可以在左侧「方案工作台」点「生成 Demo」直接试用交互原型；如需真正生成完整工程代码，请先到左下角「设置」配置模型钥匙。",
    ].join("\n");
  }
  if (
    priorUserTurns > 0 &&
    (isShopNeed(prompt) || isPersonalTasksNeed(prompt) || isStudioNeed(prompt))
  ) {
    return [
      "（本地练习沙箱：未连接 AI 模型）",
      `收到你的补充：「${prompt}」。`,
      "我会按你的补充保留默认设定（电脑手机都能用、数据本地安全保存、防重复/防误操作）。",
      "你可以前往左侧「方案工作台」生成并试玩对应交互原型，或先到「设置」配置模型钥匙以启用真实代码生成。",
    ].join("\n");
  }
  return `收到第 ${priorUserTurns + 1} 条消息：「${prompt}」。这是一段本地练习沙箱回复（未连接 AI 模型，不会改写项目文件），用于测试逐字显示和停止按钮。`;
}

export class DemoChatAdapter implements ChatAdapter {
  constructor(private readonly tickMs = 40) {}

  info(): ChatAdapterInfo {
    return {
      id: "demo",
      label: "练习沙箱（可选）",
      control_mode: "GATEWAY_ENFORCED",
      verified_on: "",
      available: true,
      // 演示：不发真实工具调用（TASK-J.1）
      tool_mode: "read_only",
    };
  }

  async *run(input: AdapterRunInput): AsyncIterable<AdapterEvent> {
    const sleep = (ms: number) =>
      new Promise<void>((resolve) => {
        const t = setTimeout(resolve, ms);
        input.signal.addEventListener("abort", () => {
          clearTimeout(t);
          resolve();
        });
      });
    if (!input.nativeSessionId) {
      yield { kind: "session", native_session_id: `demo-${Date.now()}` };
    }
    const prior = input.history.filter((h) => h.role === "user").length;
    const reply = buildSandboxReply(input.prompt, prior);
    yield {
      kind: "tool_call",
      tool_id: "demo-1",
      name: "Read",
      input: { file_path: "README.md" },
    };
    yield {
      kind: "tool_result",
      tool_id: "demo-1",
      output: "（演示）读取完成",
      is_error: false,
    };
    for (const ch of reply) {
      if (input.signal.aborted) return;
      yield { kind: "delta", text: ch };
      await sleep(this.tickMs);
    }
  }
}
