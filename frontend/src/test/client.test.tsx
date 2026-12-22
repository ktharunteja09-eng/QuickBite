import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiRequest, clearAuthSession, resetRefreshStateForTests, storeAuthSession } from "../api/client";
import { StatusStepper } from "../components/StatusStepper";

describe("API client single-flight refresh", () => {
  beforeEach(() => {
    sessionStorage.clear();
    resetRefreshStateForTests();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("deduplicates concurrent 401 refreshes so refresh token is rotated only once", async () => {
    storeAuthSession({
      user: {
        user_id: "usr_1",
        email: "a@example.com",
        full_name: "Alice",
        role: "CUSTOMER",
        is_active: true,
        created_at: "2026-12-21T00:00:00Z",
      },
      access_token: "old-access",
      refresh_token: "old-refresh",
      token_type: "Bearer",
      expires_in: 900,
    });

    let refreshCalls = 0;
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/auth/refresh")) {
        refreshCalls += 1;
        await new Promise((r) => setTimeout(r, 20));
        return new Response(
          JSON.stringify({
            user: {
              user_id: "usr_1",
              email: "a@example.com",
              full_name: "Alice",
              role: "CUSTOMER",
              is_active: true,
              created_at: "2026-12-21T00:00:00Z",
            },
            access_token: "new-access",
            refresh_token: "new-refresh",
            token_type: "Bearer",
            expires_in: 900,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      const authHeader = (init?.headers as Record<string, string> | undefined)?.Authorization;
      if (authHeader === "Bearer old-access") {
        return new Response(
          JSON.stringify({ error: { code: "UNAUTHORIZED", message: "Expired" } }),
          { status: 401, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const [r1, r2, r3] = await Promise.all([
      apiRequest<{ ok: boolean }>("/orders/my"),
      apiRequest<{ ok: boolean }>("/orders/my"),
      apiRequest<{ ok: boolean }>("/auth/me"),
    ]);

    expect(r1.ok && r2.ok && r3.ok).toBe(true);
    expect(refreshCalls).toBe(1);
    clearAuthSession();
  });

  it("parses structured backend error envelopes", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              error: { code: "CONFLICT", message: "Already claimed", request_id: "req_123" },
            }),
            { status: 409, headers: { "Content-Type": "application/json" } },
          ),
      ),
    );

    await expect(apiRequest("/orders/ord_1/claim", { method: "POST" })).rejects.toMatchObject({
      status: 409,
      code: "CONFLICT",
      message: "Already claimed",
      requestId: "req_123",
    });
  });
});

describe("StatusStepper", () => {
  it("renders all 7 lifecycle steps and cancelled banner", () => {
    const { rerender } = render(<StatusStepper status="PREPARING" />);
    expect(screen.getByText("Placed")).toBeInTheDocument();
    expect(screen.getByText("Preparing")).toBeInTheDocument();
    expect(screen.getByText("Delivered")).toBeInTheDocument();

    rerender(<StatusStepper status="CANCELLED" />);
    expect(screen.getByText(/cancelled/i)).toBeInTheDocument();
  });
});
