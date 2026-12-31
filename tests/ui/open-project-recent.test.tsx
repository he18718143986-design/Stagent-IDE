/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { OpenProjectEntry } from "../../src/components/layout/OpenProjectEntry";

const fetchMock = vi.fn();

describe("TASK-D.1c / C.8c OpenProjectEntry", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    sessionStorage.clear();
    sessionStorage.setItem("stagent.sessionToken", "a".repeat(64));
    sessionStorage.setItem("stagent.baseUrl", "http://127.0.0.1:3005");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    sessionStorage.clear();
  });

  it("展开后展示最近列表；无任意路径选择器", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          items: [
            {
              path: "/Users/tina/Desktop/1020",
              name: "1020",
              lastOpenedAt: "2026-10-24T00:00:00.000Z",
            },
            {
              path: "/tmp/demo",
              name: "demo",
              lastOpenedAt: "2026-10-23T00:00:00.000Z",
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );

    render(
      <OpenProjectEntry repoName="1020" repoPath="/Users/tina/Desktop/1020" />,
    );
    fireEvent.click(screen.getByTestId("open-project"));
    expect(screen.getByTestId("open-project-panel")).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByTestId("recent-projects-list")).toBeInTheDocument();
    });
    const items = screen.getAllByTestId("recent-project-item");
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveAttribute("data-path", "/Users/tina/Desktop/1020");
    expect(items[0]).toHaveAttribute("data-current", "true");

    // 负例：本卡不出现任意路径系统选择器（D.1e）
    expect(document.querySelector('input[type="file"]')).toBeNull();
    expect(
      document.querySelector("input[webkitdirectory], input[directory]"),
    ).toBeNull();
    expect(screen.getByTestId("paste-path-input")).toBeInTheDocument();
  });

  it("空列表提示粘贴路径，不把终端当唯一出路", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ items: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    render(<OpenProjectEntry repoName="x" repoPath="/tmp/x" />);
    fireEvent.click(screen.getByTestId("open-project"));
    await waitFor(() => {
      expect(screen.getByTestId("recent-projects-empty")).toBeInTheDocument();
    });
    expect(screen.getByTestId("recent-projects-empty")).toHaveTextContent(
      "粘贴",
    );
    // 终端命令在高级区，默认不展开
    expect(screen.queryByTestId("copy-open-project-command")).toBeNull();
    fireEvent.click(screen.getByTestId("open-project-advanced-toggle"));
    expect(screen.getByTestId("copy-open-project-command")).toBeInTheDocument();
  });

  it("点击一项请求 open 并用 launchUrl 跳转（带 token）", async () => {
    fetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            items: [
              {
                path: "/tmp/demo",
                name: "demo",
                lastOpenedAt: "2026-10-24T00:00:00.000Z",
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            path: "/tmp/demo",
            port: 3008,
            reused: true,
            sameOrigin: true,
            uiUrl: "http://127.0.0.1:3008",
            launchUrl: "http://127.0.0.1:3008/#token=deadbeef",
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      );

    const assign = vi.fn();
    vi.stubGlobal("location", {
      ...window.location,
      assign,
    });

    render(<OpenProjectEntry repoName="x" repoPath="/tmp/x" />);
    fireEvent.click(screen.getByTestId("open-project"));
    await waitFor(() => screen.getByTestId("recent-project-item"));
    fireEvent.click(screen.getByTestId("recent-project-item"));

    await waitFor(() => {
      expect(assign).toHaveBeenCalledWith(
        "http://127.0.0.1:3008/#token=deadbeef",
      );
    });

    const openCall = fetchMock.mock.calls.find((c) =>
      String(c[0]).includes("/api/recent-projects/open"),
    );
    expect(openCall).toBeTruthy();
    expect(String(openCall?.[1]?.body)).toContain("/tmp/demo");
  });

  it("C.8c：粘贴绝对路径可打开", async () => {
    fetchMock
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ items: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            path: "/tmp/pasted-proj",
            port: 3009,
            reused: false,
            sameOrigin: true,
            uiUrl: "http://127.0.0.1:3009",
            launchUrl: "http://127.0.0.1:3009/#token=cafebabe",
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      );

    const assign = vi.fn();
    vi.stubGlobal("location", {
      ...window.location,
      assign,
    });

    render(<OpenProjectEntry repoName="x" repoPath="/tmp/x" />);
    fireEvent.click(screen.getByTestId("open-project"));
    await waitFor(() => screen.getByTestId("paste-path-input"));
    fireEvent.change(screen.getByTestId("paste-path-input"), {
      target: { value: "/tmp/pasted-proj" },
    });
    fireEvent.click(screen.getByTestId("paste-path-submit"));

    await waitFor(() => {
      expect(assign).toHaveBeenCalledWith(
        "http://127.0.0.1:3009/#token=cafebabe",
      );
    });
    const openCall = fetchMock.mock.calls.find((c) =>
      String(c[0]).includes("/api/recent-projects/open"),
    );
    expect(String(openCall?.[1]?.body)).toContain("/tmp/pasted-proj");
  });

  it("C.8c：无 token 时不给一键重开，改给可复制的终端命令，不锁死", async () => {
    sessionStorage.removeItem("stagent.sessionToken");
    const assign = vi.fn();
    vi.stubGlobal("location", {
      ...window.location,
      assign,
    });

    render(<OpenProjectEntry repoName="x" repoPath="/tmp/x" />);
    fireEvent.click(screen.getByTestId("open-project"));
    // 无钥匙一键重开已因凭据安全停用：没有重开按钮，也不打 /api/session/relaunch
    expect(screen.queryByTestId("relaunch-with-token")).toBeNull();
    const relaunch = screen.getByTestId("open-project-relaunch");
    expect(relaunch).toHaveTextContent("已停用无钥匙一键重开");
    expect(screen.getByTestId("copy-reopen-command")).toBeEnabled();
    expect(screen.getByTestId("paste-path-input")).toBeDisabled();
    expect(
      fetchMock.mock.calls.some((c) =>
        String(c[0]).includes("/api/session/relaunch"),
      ),
    ).toBe(false);
    expect(assign).not.toHaveBeenCalled();
  });
});
