// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ModelKeyPanel } from "../routes/index";

afterEach(() => {
  cleanup();
});

describe("ModelKeyPanel 默认供应商与模型名一致性", () => {
  const conn = { baseUrl: "http://127.0.0.1:3001", token: "tok-test-123456" };

  it("未配置模型且无 provider 时保持 deepseek + deepseek-chat 一致默认", () => {
    render(
      <ModelKeyPanel
        conn={conn}
        connected={true}
        settings={{
          configured: false,
          model: "gpt-4o-mini",
          source: "none",
        }}
        onSaved={vi.fn()}
      />,
    );
    expect(
      (screen.getByTestId("model-provider") as HTMLSelectElement).value,
    ).toBe("deepseek");
    expect((screen.getByTestId("model-name") as HTMLInputElement).value).toBe(
      "deepseek-chat",
    );
  });

  it("已配置 OpenAI 时准确同步 openai + gpt-4o-mini", () => {
    render(
      <ModelKeyPanel
        conn={conn}
        connected={true}
        settings={{
          configured: true,
          provider: "openai",
          model: "gpt-4o-mini",
          source: "runtime",
        }}
        onSaved={vi.fn()}
      />,
    );
    expect(
      (screen.getByTestId("model-provider") as HTMLSelectElement).value,
    ).toBe("openai");
    expect((screen.getByTestId("model-name") as HTMLInputElement).value).toBe(
      "gpt-4o-mini",
    );
  });

  it("切换供应商时自动联动默认模型名", () => {
    render(
      <ModelKeyPanel
        conn={conn}
        connected={true}
        settings={{
          configured: false,
          model: "gpt-4o-mini",
          source: "none",
        }}
        onSaved={vi.fn()}
      />,
    );
    const providerSelect = screen.getByTestId(
      "model-provider",
    ) as HTMLSelectElement;
    const modelInput = screen.getByTestId("model-name") as HTMLInputElement;

    fireEvent.change(providerSelect, { target: { value: "openai" } });
    expect(modelInput.value).toBe("gpt-4o-mini");

    fireEvent.change(providerSelect, { target: { value: "deepseek" } });
    expect(modelInput.value).toBe("deepseek-chat");
  });
});
