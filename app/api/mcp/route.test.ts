import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  canUserIdAddTransaction: vi.fn(),
  getBudgetAlert: vi.fn(),
  create: vi.fn(),
  createMany: vi.fn(),
  findMany: vi.fn(),
  findFirst: vi.fn(),
  updateMany: vi.fn(),
  deleteMany: vi.fn(),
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
  canUserIdAddTransaction: mocks.canUserIdAddTransaction,
}));
vi.mock("@/app/_data/ensure-recurring-transactions", () => ({
  ensureRecurringTransactionsByUserId: async () => true,
}));
vi.mock("@/app/_data/get-user-subscription", () => ({
  getSubscriptionByUserId: async () => ({ hasPremiumPlan: true }),
}));
vi.mock("@/app/_data/get-dashboard", () => ({
  getDashboardByUserId: async () => ({
    totalExpensePerCategory: [],
    previousMonth: {},
  }),
}));
vi.mock("@/app/_lib/budgets/queries", () => ({
  getBudgetsForMonth: async () => ({ effective: {} }),
}));
vi.mock("@/app/_lib/budgets/alert", () => ({
  getBudgetAlert: mocks.getBudgetAlert,
}));
vi.mock("@/app/_lib/prisma", () => ({
  db: {
    transaction: {
      create: mocks.create,
      createMany: mocks.createMany,
      findMany: mocks.findMany,
      findFirst: mocks.findFirst,
      updateMany: mocks.updateMany,
      deleteMany: mocks.deleteMany,
    },
    recurringTransaction: mocks.recurring,
  },
}));

import { POST } from "./route";

const API_KEY = "chave-de-teste-com-mais-de-32-caracteres";

const SECOND_API_KEY = "segunda-chave-com-mais-de-32-caracteres";

const THIRD_API_KEY = "terceira-chave-com-mais-de-32-caracteres";

const beer = {
  name: "Cerveja no supermercado",
  amount: 8,
  type: "EXPENSE",
  category: "ENTERTAINMENT",
  paymentMethod: "PIX",
};

const post = (
  method: string,
  params: object = {},
  key: string | null = API_KEY,
) =>
  POST(
    new Request("http://localhost/api/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...(key === null ? {} : { authorization: `Bearer ${key}` }),
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }),
  );

/** A resposta pode vir como JSON puro ou como um evento SSE. */
const readMessage = async (response: Response) => {
  const body = await response.text();
  const event = body.split("\n").find((line) => line.startsWith("data: {"));

  return JSON.parse(event ? event.slice("data: ".length) : body);
};

const callTool = async (name: string, args: object, key = API_KEY) =>
  readMessage(await post("tools/call", { name, arguments: args }, key));

describe("/api/mcp", () => {
  beforeEach(() => {
    vi.stubEnv("MCP_API_KEY", API_KEY);
    vi.stubEnv("MCP_USER_ID", "user_dono");
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.canUserIdAddTransaction.mockResolvedValue(true);
    mocks.getBudgetAlert.mockResolvedValue(null);
    mocks.create.mockResolvedValue({});
    mocks.createMany.mockResolvedValue({ count: 0 });
    mocks.findMany.mockResolvedValue([]);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  describe("chave", () => {
    it.each([
      ["sem MCP_API_KEY", "MCP_API_KEY", ""],
      ["com chave curta demais", "MCP_API_KEY", "curta"],
      ["sem MCP_USER_ID", "MCP_USER_ID", ""],
    ])("fica bloqueada (503) %s", async (_, name, value) => {
      vi.stubEnv(name, value);

      const response = await post("tools/list", {}, value || API_KEY);

      expect(response.status).toBe(503);
    });

    it.each([
      ["sem chave", null],
      ["com chave errada", "outra-chave-com-mais-de-32-caracteres-aqui"],
      ["com parte da chave", API_KEY.slice(0, -1)],
    ])("recusa (401) %s, sem tocar no banco", async (_, key) => {
      const response = await post(
        "tools/call",
        { name: "criar_transacao", arguments: beer },
        key,
      );

      expect(response.status).toBe(401);
      expect(mocks.create).not.toHaveBeenCalled();
    });
  });

  describe("mais de uma pessoa", () => {
    beforeEach(() => {
      vi.stubEnv("MCP_API_KEY_2", SECOND_API_KEY);
      vi.stubEnv("MCP_USER_ID_2", "user_segunda");
      vi.stubEnv("MCP_API_KEY_3", THIRD_API_KEY);
      vi.stubEnv("MCP_USER_ID_3", "user_terceira");
    });

    it.each([
      [API_KEY, "user_dono"],
      [SECOND_API_KEY, "user_segunda"],
      [THIRD_API_KEY, "user_terceira"],
    ])("a chave %s só cria e lista em %s", async (key, userId) => {
      await callTool("criar_transacao", beer, key);
      await callTool("listar_transacoes", {}, key);

      expect(mocks.canUserIdAddTransaction.mock.calls).toEqual([[userId]]);
      expect(mocks.create.mock.calls[0][0].data.userId).toBe(userId);
      // Uma busca de duplicada (ao criar) e uma da listagem.
      expect(
        mocks.findMany.mock.calls.map(([{ where }]) => where.userId),
      ).toEqual([userId, userId]);
    });

    it("recusa chave que não é de ninguém", async () => {
      const response = await post("tools/list", {}, "x".repeat(40));

      expect(response.status).toBe(401);
    });

    it.each([
      ["com dono", API_KEY, "user_segunda"],
      ["sem dono", API_KEY, ""],
      ["com espaço sobrando", `${API_KEY} `, "user_segunda"],
    ])(
      "recusa chave repetida em duas contas (%s), em vez de escolher uma",
      async (_, key, userId) => {
        vi.stubEnv("MCP_API_KEY_2", key);
        vi.stubEnv("MCP_USER_ID_2", userId);

        expect((await post("tools/list")).status).toBe(401);
      },
    );

    it("não aceita a segunda chave se ela apontar para o dono da primeira", async () => {
      vi.stubEnv("MCP_USER_ID_2", "user_dono");

      expect((await post("tools/list")).status).toBe(200);
      expect((await post("tools/list", {}, SECOND_API_KEY)).status).toBe(401);
    });

    it.each([
      ["chave curta", "MCP_API_KEY_2", "curta"],
      ["sem dono", "MCP_USER_ID_2", ""],
    ])(
      "segunda conta mal configurada (%s) não entra nem derruba a primeira",
      async (_, name, value) => {
        vi.stubEnv(name, value);

        const first = await post("tools/list");
        const second = await post(
          "tools/list",
          {},
          process.env.MCP_API_KEY_2 ?? "",
        );

        expect(first.status).toBe(200);
        expect(second.status).toBe(401);
      },
    );
  });

  it("oferece só as ações previstas", async () => {
    const { result } = await readMessage(await post("tools/list"));

    expect(result.tools.map((tool: { name: string }) => tool.name)).toEqual([
      "criar_transacao",
      "listar_transacoes",
      "corrigir_transacao",
      "apagar_transacao",
      "resumo_do_mes",
      "criar_conta_fixa",
      "listar_contas_fixas",
      "corrigir_conta_fixa",
      "parar_conta_fixa",
    ]);
  });

  describe("cada ferramenta chama a ação certa, na conta do dono da chave", () => {
    const id = "6f1c2b9e-3a4d-4c5e-8f7a-1b2c3d4e5f60";
    const saved = { ...beer, id, date: new Date(), dayOfMonth: 5 };

    beforeEach(() => {
      mocks.findFirst.mockResolvedValue(saved);
      mocks.updateMany.mockResolvedValue({ count: 1 });
      mocks.deleteMany.mockResolvedValue({ count: 1 });
      mocks.recurring.create.mockResolvedValue({});
      mocks.recurring.findMany.mockResolvedValue([]);
      mocks.recurring.findFirst.mockResolvedValue(saved);
      mocks.recurring.updateMany.mockResolvedValue({ count: 1 });
      mocks.recurring.deleteMany.mockResolvedValue({ count: 1 });
    });

    it.each([
      [
        "corrigir_transacao",
        { id, amount: 9 },
        "Transação corrigida",
        mocks.updateMany,
      ],
      ["apagar_transacao", { id }, "Transação apagada", mocks.deleteMany],
      [
        "corrigir_conta_fixa",
        { id, amount: 9 },
        "Conta fixa corrigida",
        mocks.recurring.updateMany,
      ],
      [
        "parar_conta_fixa",
        { id },
        "Conta fixa encerrada",
        mocks.recurring.deleteMany,
      ],
      [
        "listar_contas_fixas",
        {},
        "Nenhuma conta fixa",
        mocks.recurring.findMany,
      ],
    ])("%s", async (tool, args, text, query) => {
      const { result } = await callTool(tool, args);

      expect(result.isError).toBeFalsy();
      expect(result.content[0].text).toContain(text);
      expect(query.mock.calls[0][0].where.userId).toBe("user_dono");
    });

    it("criar_conta_fixa", async () => {
      const today = new Date().toISOString().slice(0, 10);
      const { result } = await callTool("criar_conta_fixa", {
        ...beer,
        date: today,
      });

      expect(result.content[0].text).toContain("Conta fixa criada");
      expect(mocks.recurring.create.mock.calls[0][0].data.userId).toBe(
        "user_dono",
      );
    });

    it("resumo_do_mes", async () => {
      const { result } = await callTool("resumo_do_mes", { month: "2026-12" });

      expect(result.content[0].text).toContain("Resumo de 12/2026");
    });
  });

  describe("criar_transacao", () => {
    it("cria na conta do dono da chave, mesmo se o cliente mandar outro userId", async () => {
      const { result } = await callTool("criar_transacao", {
        ...beer,
        date: "2026-12-21",
        userId: "user_invasor",
      });

      expect(result.isError).toBeFalsy();
      expect(result.content[0].text).toContain("Cerveja no supermercado");
      expect(result.content[0].text).toContain("21/12/2026");
      expect(mocks.canUserIdAddTransaction).toHaveBeenCalledWith("user_dono");
      expect(mocks.create).toHaveBeenCalledWith({
        data: {
          ...beer,
          date: new Date(2026, 11, 21, 12),
          userId: "user_dono",
        },
      });
    });

    it("sem data usa o dia de São Paulo, mesmo quando em UTC já é amanhã", async () => {
      vi.useFakeTimers({
        now: new Date("2026-12-22T01:30:00Z"),
        toFake: ["Date"],
      });

      await callTool("criar_transacao", beer);

      expect(mocks.create.mock.calls[0][0].data.date).toEqual(
        new Date(2026, 11, 21, 12),
      );
    });

    it("respeita o limite do plano grátis", async () => {
      mocks.canUserIdAddTransaction.mockResolvedValue(false);

      const { result } = await callTool("criar_transacao", beer);

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain("limite de 10 transações");
      expect(mocks.create).not.toHaveBeenCalled();
    });

    it("parcela no cartão de crédito", async () => {
      const { result } = await callTool("criar_transacao", {
        ...beer,
        amount: 100,
        paymentMethod: "CREDIT_CARD",
        installments: 3,
      });

      expect(result.isError).toBeFalsy();
      expect(mocks.createMany.mock.calls[0][0].data).toHaveLength(3);
    });

    it("recusa parcelar fora do cartão de crédito", async () => {
      const { result } = await callTool("criar_transacao", {
        ...beer,
        installments: 3,
      });

      expect(result.isError).toBe(true);
      expect(mocks.createMany).not.toHaveBeenCalled();
    });

    it("avisa quando a categoria passa do orçamento", async () => {
      mocks.getBudgetAlert.mockResolvedValue({
        category: "ENTERTAINMENT",
        spent: 210,
        budget: 200,
      });

      const { result } = await callTool("criar_transacao", beer);

      expect(result.content[0].text).toContain(
        "Entretenimento passou do orçamento",
      );
    });

    it.each([8.1, 0.07, 19.99, 1234.56, 99999999.99])(
      "aceita o valor %s",
      async (amount) => {
        await callTool("criar_transacao", { ...beer, amount });

        expect(mocks.create.mock.calls[0][0].data.amount).toBe(amount);
      },
    );

    it.each([
      ["valor zero", { amount: 0 }],
      ["valor negativo", { amount: -8 }],
      ["fração de centavo", { amount: 8.005 }],
      ["valor que não cabe no banco", { amount: 100_000_000 }],
      ["data que não existe", { date: "2026-02-30" }],
      ["ano com zeros à esquerda", { date: "0026-12-21" }],
      ["ano distante demais", { date: "2126-12-21" }],
      ["categoria desconhecida", { category: "CERVEJA" }],
      ["nome em branco", { name: "   " }],
    ])("recusa %s", async (_, override) => {
      const { result, error } = await callTool("criar_transacao", {
        ...beer,
        ...override,
      });

      expect(result?.isError || error).toBeTruthy();
      expect(mocks.create).not.toHaveBeenCalled();
    });

    it("em erro inesperado, não expõe o erro e manda conferir antes de repetir", async () => {
      mocks.create.mockRejectedValue(new Error("senha do banco no erro"));

      const { result } = await callTool("criar_transacao", beer);

      expect(result.isError).toBe(true);
      expect(result.content[0].text).not.toContain("senha");
      expect(result.content[0].text).not.toContain("Tente novamente");
      expect(result.content[0].text).toContain("listar_transacoes");
    });
  });

  it("lista só as transações do dono da chave", async () => {
    mocks.findMany.mockResolvedValue([
      { ...beer, date: new Date("2026-12-21T15:00:00Z") },
    ]);

    const { result } = await callTool("listar_transacoes", { limit: 5 });

    expect(mocks.findMany).toHaveBeenCalledWith({
      where: { userId: "user_dono" },
      orderBy: { createdAt: "desc" },
      take: 6,
    });
    expect(result.content[0].text).toMatch(/^21\/12\/2026 \| Cerveja/);
  });
});
