import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  getSubscription: vi.fn(),
  generateDue: vi.fn(),
}));

vi.mock("@clerk/nextjs/server", () => ({ auth: mocks.auth }));
vi.mock("@/app/_data/get-user-subscription", () => ({
  getSubscriptionByUserId: mocks.getSubscription,
}));
vi.mock("@/app/_lib/recurring/generate", () => ({
  generateDueRecurringTransactions: mocks.generateDue,
}));

import {
  ensureRecurringTransactions,
  ensureRecurringTransactionsByUserId,
} from "./index";

describe("ensureRecurringTransactions", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.auth.mockResolvedValue({ userId: "user_1" });
    mocks.getSubscription.mockResolvedValue({ hasPremiumPlan: true });
    mocks.generateDue.mockResolvedValue(0);
  });

  it("gera para o usuário Premium", async () => {
    expect(await ensureRecurringTransactionsByUserId("user_1")).toBe(true);
    expect(mocks.getSubscription).toHaveBeenCalledWith("user_1");
    expect(mocks.generateDue).toHaveBeenCalledWith("user_1");
  });

  it("sem Premium não gera, e isso não é falha", async () => {
    mocks.getSubscription.mockResolvedValue({ hasPremiumPlan: false });

    expect(await ensureRecurringTransactionsByUserId("user_1")).toBe(true);
    expect(mocks.generateDue).not.toHaveBeenCalled();
  });

  it("não lança erro, mas avisa que falhou", async () => {
    mocks.getSubscription.mockRejectedValue(new Error("Clerk fora do ar"));

    expect(await ensureRecurringTransactionsByUserId("user_1")).toBe(false);
  });

  it("no site, usa o usuário logado e ignora quem não está", async () => {
    await ensureRecurringTransactions();
    expect(mocks.generateDue).toHaveBeenCalledWith("user_1");

    mocks.generateDue.mockClear();
    mocks.auth.mockResolvedValue({ userId: null });
    await ensureRecurringTransactions();
    expect(mocks.generateDue).not.toHaveBeenCalled();
  });
});
