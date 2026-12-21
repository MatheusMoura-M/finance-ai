import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  getUser: vi.fn(),
  count: vi.fn(),
}));

vi.mock("@clerk/nextjs/server", () => ({
  auth: mocks.auth,
  clerkClient: async () => ({ users: { getUser: mocks.getUser } }),
}));
vi.mock("@/app/_lib/prisma", () => ({
  db: { transaction: { count: mocks.count } },
}));

import { canUserAddTransaction, canUserIdAddTransaction } from "./index";

const user = (subscriptionPlan?: string) => ({
  publicMetadata: { subscriptionPlan },
  privateMetadata: {},
});

describe("limite do plano grátis", () => {
  beforeEach(() => {
    mocks.auth.mockResolvedValue({ userId: "user_1" });
    mocks.getUser.mockResolvedValue(user());
  });

  it.each([
    [9, true],
    [10, false],
  ])("com %i transações no mês, pode criar: %s", async (count, expected) => {
    mocks.count.mockResolvedValue(count);

    expect(await canUserIdAddTransaction("user_1")).toBe(expected);
    expect(await canUserAddTransaction()).toBe(expected);
  });

  it("Premium não tem limite", async () => {
    mocks.getUser.mockResolvedValue(user("premium"));

    expect(await canUserAddTransaction()).toBe(true);
    expect(mocks.count).not.toHaveBeenCalled();
  });

  it("pelo site, exige estar logado", async () => {
    mocks.auth.mockResolvedValue({ userId: null });

    await expect(canUserAddTransaction()).rejects.toThrow("Unauthorized");
  });
});
