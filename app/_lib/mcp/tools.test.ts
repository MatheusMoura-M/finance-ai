import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  hasPremiumPlan: true,
  ensureRecurring: vi.fn(),
  queryRaw: vi.fn(),
  getBudgetAlert: vi.fn(),
  getBudgetsForMonth: vi.fn(),
  getDashboardByUserId: vi.fn(),
  transaction: {
    create: vi.fn(),
    createMany: vi.fn(),
    findMany: vi.fn(),
    findFirst: vi.fn(),
    updateMany: vi.fn(),
    deleteMany: vi.fn(),
  },
  recurring: {
    create: vi.fn(),
    findMany: vi.fn(),
    findFirst: vi.fn(),
    updateMany: vi.fn(),
    deleteMany: vi.fn(),
  },
}));

vi.mock("@/app/_data/can-user-add-transaction", () => ({
  FREE_PLAN_MONTHLY_TRANSACTIONS_LIMIT: 10,
  canUserIdAddTransaction: async () => true,
}));
vi.mock("@/app/_data/get-user-subscription", () => ({
  getSubscriptionByUserId: async () => ({
    hasPremiumPlan: mocks.hasPremiumPlan,
  }),
}));
vi.mock("@/app/_data/ensure-recurring-transactions", () => ({
  ensureRecurringTransactionsByUserId: mocks.ensureRecurring,
}));
vi.mock("@/app/_data/get-dashboard", () => ({
  getDashboardByUserId: mocks.getDashboardByUserId,
}));
vi.mock("@/app/_lib/budgets/alert", () => ({
  getBudgetAlert: mocks.getBudgetAlert,
}));
vi.mock("@/app/_lib/budgets/queries", () => ({
  getBudgetsForMonth: mocks.getBudgetsForMonth,
}));
vi.mock("@/app/_lib/prisma", () => ({
  db: {
    $queryRaw: mocks.queryRaw,
    transaction: mocks.transaction,
    recurringTransaction: mocks.recurring,
  },
}));

import { Prisma } from "@prisma/client";
import {
  addRecurring,
  listRecurring,
  stopRecurring,
  updateRecurring,
} from "./recurring";
import { updateRecurringInput, updateTransactionInput } from "./schemas";
import { getMonthSummary } from "./summary";
import {
  addTransaction,
  listTransactions,
  removeTransaction,
  updateTransaction,
} from "./transactions";

const USER = "user_1";
const ID = "6f1c2b9e-3a4d-4c5e-8f7a-1b2c3d4e5f60";

const beer = {
  name: "Cerveja",
  amount: 8,
  type: "EXPENSE" as const,
  category: "ENTERTAINMENT" as const,
  paymentMethod: "PIX" as const,
};
const newBeer = {
  ...beer,
  date: "2026-12-21",
  installments: 1,
  allowDuplicate: false,
};
const savedBeer = {
  ...beer,
  id: ID,
  date: new Date("2026-12-21T15:00:00Z"),
  installmentGroupId: null,
  recurringTransactionId: null,
};
const savedRent = { ...beer, id: ID, name: "Aluguel", dayOfMonth: 5 };

describe("ações do conector", () => {
  beforeEach(() => {
    mocks.hasPremiumPlan = true;
    mocks.ensureRecurring.mockResolvedValue(true);
    mocks.getBudgetAlert.mockResolvedValue(null);
    mocks.transaction.findMany.mockResolvedValue([]);
    mocks.transaction.findFirst.mockResolvedValue(savedBeer);
    mocks.transaction.updateMany.mockResolvedValue({ count: 1 });
    mocks.transaction.deleteMany.mockResolvedValue({ count: 1 });
    mocks.recurring.findMany.mockResolvedValue([]);
    mocks.recurring.findFirst.mockResolvedValue(savedRent);
    mocks.recurring.updateMany.mockResolvedValue({ count: 1 });
    mocks.recurring.deleteMany.mockResolvedValue({ count: 1 });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe("duplicada ao criar", () => {
    it("não cria se já há uma igual no dia, ignorando acento e maiúscula", async () => {
      mocks.transaction.findMany.mockResolvedValue([
        { ...savedBeer, name: "CERVÉJA" },
      ]);

      await expect(addTransaction(USER, newBeer)).rejects.toThrow(
        "Nada foi criado",
      );
      expect(mocks.transaction.create).not.toHaveBeenCalled();
      expect(mocks.transaction.findMany).toHaveBeenCalledWith({
        where: {
          userId: USER,
          amount: 8,
          type: "EXPENSE",
          // O dia inteiro de São Paulo (UTC-3).
          date: {
            gte: new Date("2026-12-21T03:00:00Z"),
            lt: new Date("2026-12-22T03:00:00Z"),
          },
        },
      });
    });

    it("lança as contas fixas do mês antes de procurar", async () => {
      await addTransaction(USER, newBeer);

      expect(mocks.ensureRecurring.mock.invocationCallOrder[0]).toBeLessThan(
        mocks.transaction.findMany.mock.invocationCallOrder[0],
      );
    });

    it("cria se o nome for outro", async () => {
      mocks.transaction.findMany.mockResolvedValue([
        { ...savedBeer, name: "Refrigerante" },
      ]);

      await addTransaction(USER, newBeer);

      expect(mocks.transaction.create).toHaveBeenCalledTimes(1);
    });

    it("cria quando o usuário confirma que é outra compra", async () => {
      mocks.transaction.findMany.mockResolvedValue([savedBeer]);

      await addTransaction(USER, { ...newBeer, allowDuplicate: true });

      expect(mocks.transaction.create).toHaveBeenCalledTimes(1);
    });

    it("em compra parcelada, compara com a primeira parcela", async () => {
      mocks.transaction.findMany.mockResolvedValue([
        { ...savedBeer, name: "TV (1/3)" },
      ]);

      await expect(
        addTransaction(USER, {
          ...newBeer,
          name: "TV",
          amount: 100,
          paymentMethod: "CREDIT_CARD",
          installments: 3,
        }),
      ).rejects.toThrow("Nada foi criado");
      expect(mocks.transaction.findMany.mock.calls[0][0].where.amount).toBe(
        33.34,
      );
    });
  });

  describe("listar", () => {
    it("lança as contas fixas antes e mostra o id", async () => {
      mocks.transaction.findMany.mockResolvedValue([savedBeer]);

      const text = await listTransactions(USER, { limit: 10 });

      expect(mocks.ensureRecurring).toHaveBeenCalledWith(USER);
      expect(text).toContain(`id: ${ID}`);
    });

    it("filtra por mês e categoria, sempre do próprio usuário", async () => {
      await listTransactions(USER, {
        month: "2026-02",
        category: "FOOD",
        limit: 5,
      });

      const { where, take } = mocks.transaction.findMany.mock.calls[0][0];
      expect(where.userId).toBe(USER);
      expect(where.category).toEqual({ in: ["FOOD"] });
      expect(where.date.gte).toEqual(new Date(2026, 1, 1));
      expect(where.date.lte).toEqual(new Date(2026, 1, 28, 23, 59, 59, 999));
      // Uma a mais, para saber se cortou.
      expect(take).toBe(6);
    });

    it("avisa quando a lista foi cortada, e só nesse caso", async () => {
      mocks.transaction.findMany.mockResolvedValue([savedBeer, savedBeer]);

      expect(await listTransactions(USER, { limit: 1 })).toContain(
        "Lista cortada em 1",
      );
      expect(await listTransactions(USER, { limit: 2 })).not.toContain(
        "cortada",
      );
    });

    it("busca por nome só entre as transações do próprio usuário", async () => {
      mocks.queryRaw.mockResolvedValue([{ id: ID }]);

      await listTransactions(USER, { search: "Água", limit: 5 });

      expect(mocks.queryRaw.mock.calls[0]).toContain(USER);
      expect(mocks.queryRaw.mock.calls[0]).toContain("%agua%");
      expect(mocks.transaction.findMany.mock.calls[0][0].where).toEqual({
        userId: USER,
        id: { in: [ID] },
      });
    });

    it("avisa se as contas fixas não puderam ser lançadas", async () => {
      mocks.ensureRecurring.mockResolvedValue(false);

      expect(await listTransactions(USER, { limit: 5 })).toContain(
        "não consegui lançar as contas fixas",
      );
    });
  });

  describe("corrigir", () => {
    it("muda só o que foi informado, e só do próprio usuário", async () => {
      const input = updateTransactionInput.parse({ id: ID, amount: 9 });

      await updateTransaction(USER, input);

      expect(mocks.transaction.updateMany).toHaveBeenCalledWith({
        where: { id: ID, userId: USER },
        data: { amount: 9 },
      });
      expect(mocks.transaction.findFirst).toHaveBeenCalledWith({
        where: { id: ID, userId: USER },
      });
    });

    it("mostra como era e como ficou", async () => {
      mocks.transaction.findFirst
        .mockResolvedValueOnce(savedBeer)
        .mockResolvedValueOnce({ ...savedBeer, amount: 9 });

      const text = await updateTransaction(USER, { id: ID, amount: 9 });

      expect(text).toMatch(/Antes: .*8,00/);
      expect(text).toMatch(/Agora: .*9,00/);
    });

    it("não usa o horário das contas fixas, para não bloquear o lançamento do mês", async () => {
      await updateTransaction(USER, { id: ID, date: "2027-01-05" });

      expect(mocks.transaction.updateMany.mock.calls[0][0].data.date).toEqual(
        new Date(2027, 0, 5, 12, 0, 1),
      );
    });

    it("explica quando a data repete outro lançamento da mesma conta fixa", async () => {
      mocks.transaction.updateMany.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError("repetido", {
          code: "P2002",
          clientVersion: "7",
        }),
      );

      await expect(
        updateTransaction(USER, { id: ID, date: "2027-01-05" }),
      ).rejects.toThrow("Nada mudou");
    });

    it("recusa sem nada para mudar", async () => {
      await expect(updateTransaction(USER, { id: ID })).rejects.toThrow(
        "Informe o que corrigir",
      );
      expect(mocks.transaction.updateMany).not.toHaveBeenCalled();
    });

    it("transação de outra pessoa é como se não existisse", async () => {
      mocks.transaction.findFirst.mockResolvedValue(null);

      await expect(
        updateTransaction(USER, { id: ID, amount: 9 }),
      ).rejects.toThrow("Transação não encontrada.");
      expect(mocks.transaction.updateMany).not.toHaveBeenCalled();
    });
  });

  describe("apagar", () => {
    it("apaga só a do próprio usuário e diz qual foi", async () => {
      const text = await removeTransaction(USER, { id: ID, scope: "single" });

      expect(mocks.transaction.deleteMany).toHaveBeenCalledWith({
        where: { id: ID, userId: USER },
      });
      expect(text).toContain("Cerveja");
    });

    it("todas as parcelas: apaga o grupo, restrito ao usuário", async () => {
      mocks.transaction.findFirst.mockResolvedValue({
        ...savedBeer,
        installmentGroupId: "grupo",
      });
      mocks.transaction.deleteMany.mockResolvedValue({ count: 3 });
      mocks.transaction.findMany.mockResolvedValue([
        { ...savedBeer, name: "TV (1/3)" },
        { ...savedBeer, name: "TV (2/3)" },
        { ...savedBeer, name: "TV (3/3)" },
      ]);

      const text = await removeTransaction(USER, {
        id: ID,
        scope: "allInstallments",
      });

      expect(mocks.transaction.deleteMany).toHaveBeenCalledWith({
        where: { userId: USER, installmentGroupId: "grupo" },
      });
      expect(text).toContain("3 parcelas apagadas");
      expect(text).toContain("TV (1/3)");
      expect(text).toContain("TV (3/3)");
      expect(mocks.transaction.findMany.mock.calls[0][0].where).toEqual({
        userId: USER,
        installmentGroupId: "grupo",
      });
    });

    it("não apaga a de outra pessoa", async () => {
      mocks.transaction.findFirst.mockResolvedValue(null);

      await expect(
        removeTransaction(USER, { id: ID, scope: "single" }),
      ).rejects.toThrow("Transação não encontrada.");
      expect(mocks.transaction.findFirst).toHaveBeenCalledWith({
        where: { id: ID, userId: USER },
      });
      expect(mocks.transaction.deleteMany).not.toHaveBeenCalled();
    });

    it("uma parcela só: avisa que as outras continuam", async () => {
      mocks.transaction.findFirst.mockResolvedValue({
        ...savedBeer,
        installmentGroupId: "grupo",
      });

      expect(
        await removeTransaction(USER, { id: ID, scope: "single" }),
      ).toContain("outras parcelas desta compra continuam");
    });
  });

  describe("resumo do mês", () => {
    beforeEach(() => {
      mocks.getDashboardByUserId.mockResolvedValue({
        depositsTotal: 5000,
        expensesTotal: 2210,
        investmentsTotal: 500,
        balance: 2290,
        totalExpensePerCategory: [
          { category: "HOUSING", totalAmount: 1500 },
          { category: "FOOD", totalAmount: 500 },
          { category: "ENTERTAINMENT", totalAmount: 210 },
        ],
        previousMonth: { expensesTotal: 1800 },
      });
      mocks.getBudgetsForMonth.mockResolvedValue({
        effective: { FOOD: 800, ENTERTAINMENT: 200, HEALTH: 300 },
      });
    });

    it("mostra quanto falta, quanto passou e orçamento ainda sem gasto", async () => {
      const text = (await getMonthSummary(USER, { month: "2026-12" })).replace(
        /\u00a0/g,
        " ",
      );

      expect(text).toContain("Resumo de 12/2026");
      expect(text).toContain("Saldo: R$ 2.290,00");
      expect(text).toContain("mês anterior: R$ 1.800,00");
      expect(text).toContain("Moradia: R$ 1.500,00 (sem orçamento)");
      expect(text).toContain("R$ 500,00 de R$ 800,00 (63%), restam R$ 300,00");
      expect(text).toContain("R$ 210,00 de R$ 200,00 (105%), passou R$ 10,00");
      expect(text).toContain("Saúde: R$ 0,00 de R$ 300,00 (0%)");
    });

    it("lança as contas fixas antes de somar", async () => {
      await getMonthSummary(USER, {});

      expect(mocks.ensureRecurring.mock.invocationCallOrder[0]).toBeLessThan(
        mocks.getDashboardByUserId.mock.invocationCallOrder[0],
      );
    });

    it("avisa se as contas fixas não puderam ser lançadas", async () => {
      mocks.ensureRecurring.mockResolvedValue(false);

      expect(await getMonthSummary(USER, {})).toContain(
        "não consegui lançar as contas fixas",
      );
    });

    it("sem mês, usa o atual em São Paulo mesmo quando em UTC já virou", async () => {
      vi.useFakeTimers({
        now: new Date("2027-01-01T01:30:00Z"),
        toFake: ["Date"],
      });

      await getMonthSummary(USER, {});

      expect(mocks.getDashboardByUserId).toHaveBeenCalledWith(USER, "12", 2026);
    });
  });

  describe("contas fixas", () => {
    const newRent = {
      ...beer,
      name: "Aluguel",
      date: "2026-12-05",
      allowDuplicate: false,
    };

    beforeEach(() => {
      vi.useFakeTimers({
        now: new Date("2026-12-22T15:00:00Z"),
        toFake: ["Date"],
      });
    });

    it("não duplica o que já foi lançado à mão a partir da primeira data", async () => {
      mocks.transaction.findMany.mockResolvedValue([
        { ...savedBeer, name: "ALUGUEL" },
      ]);

      await expect(addRecurring(USER, newRent)).rejects.toThrow(
        "a conta fixa lançaria de novo",
      );
      expect(mocks.recurring.create).not.toHaveBeenCalled();
      expect(mocks.transaction.findMany.mock.calls[0][0].where).toEqual({
        userId: USER,
        type: "EXPENSE",
        date: { gte: new Date(2026, 11, 5) },
      });
    });

    it("aceita até 24 meses atrás, que é o que o gerador lança por vez", async () => {
      await addRecurring(USER, { ...newRent, date: "2024-12-05" });
      expect(mocks.recurring.create).toHaveBeenCalledTimes(1);

      await expect(
        addRecurring(USER, { ...newRent, date: "2024-11-05" }),
      ).rejects.toThrow("no máximo 24 meses");
      expect(mocks.recurring.create).toHaveBeenCalledTimes(1);
    });

    it("cria a recorrência no dia da primeira data", async () => {
      await addRecurring(USER, newRent);

      const { data } = mocks.recurring.create.mock.calls[0][0];
      expect(data).toMatchObject({ userId: USER, dayOfMonth: 5, amount: 8 });
      expect(data.transactions.create.userId).toBe(USER);
    });

    it("é exclusiva do Plano Premium", async () => {
      mocks.hasPremiumPlan = false;

      await expect(addRecurring(USER, newRent)).rejects.toThrow(
        "Plano Premium",
      );
      expect(mocks.recurring.create).not.toHaveBeenCalled();
    });

    it("não repete uma que já existe com o mesmo nome", async () => {
      mocks.recurring.findMany.mockResolvedValue([savedRent]);

      await expect(addRecurring(USER, newRent)).rejects.toThrow(
        "Nada foi criado",
      );
      expect(mocks.recurring.create).not.toHaveBeenCalled();
      expect(mocks.recurring.findMany).toHaveBeenCalledWith({
        where: { userId: USER, type: "EXPENSE" },
      });
    });

    it("avisa que estão pausadas sem o Premium", async () => {
      mocks.hasPremiumPlan = false;
      mocks.recurring.findMany.mockResolvedValue([savedRent]);

      expect(await listRecurring(USER)).toContain("pausadas");
      expect(mocks.recurring.findMany.mock.calls[0][0].where).toEqual({
        userId: USER,
      });
    });

    it("corrige e encerra só as do próprio usuário", async () => {
      await updateRecurring(
        USER,
        updateRecurringInput.parse({ id: ID, amount: 1600, dayOfMonth: 10 }),
      );
      await stopRecurring(USER, { id: ID });

      expect(mocks.recurring.updateMany).toHaveBeenCalledWith({
        where: { id: ID, userId: USER },
        data: { amount: 1600, dayOfMonth: 10 },
      });
      expect(mocks.recurring.deleteMany).toHaveBeenCalledWith({
        where: { id: ID, userId: USER },
      });
    });

    it("conta fixa de outra pessoa é como se não existisse", async () => {
      mocks.recurring.updateMany.mockResolvedValue({ count: 0 });
      mocks.recurring.deleteMany.mockResolvedValue({ count: 0 });
      mocks.recurring.findFirst.mockResolvedValue(null);

      await expect(
        updateRecurring(USER, { id: ID, amount: 1 }),
      ).rejects.toThrow("não encontrada");
      await expect(stopRecurring(USER, { id: ID })).rejects.toThrow(
        "não encontrada",
      );
      expect(mocks.recurring.updateMany).not.toHaveBeenCalled();
      for (const [query] of mocks.recurring.findFirst.mock.calls) {
        expect(query.where).toEqual({ id: ID, userId: USER });
      }
    });
  });
});
