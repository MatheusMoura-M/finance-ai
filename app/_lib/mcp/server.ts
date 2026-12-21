import {
  TRANSACTION_CATEGORY_LABELS,
  TRANSACTION_PAYMENT_METHOD_LABELS,
  TRANSACTION_TYPE_OPTIONS,
} from "@/app/_constants/transactions";
import { canUserIdAddTransaction } from "@/app/_data/can-user-add-transaction";
import {
  ActionError,
  ActionResult,
  UNEXPECTED_ERROR_MESSAGE,
  runAction,
} from "@/app/_lib/action-result";
import { getBudgetAlert } from "@/app/_lib/budgets/alert";
import { MAX_INSTALLMENTS } from "@/app/_lib/installments/split";
import { db } from "@/app/_lib/prisma";
import { occurrenceDate } from "@/app/_lib/recurring/occurrences";
import {
  FREE_PLAN_LIMIT_MESSAGE,
  createTransaction,
} from "@/app/_lib/transactions/create";
import { formatCurrency } from "@/app/_utils/currency";
import { McpServer } from "@modelcontextprotocol/server";
import {
  TransactionCategory,
  TransactionPaymentMethod,
  TransactionType,
} from "@prisma/client";
import { formatInTimeZone } from "date-fns-tz";
import { z } from "zod";

const USER_TIME_ZONE = "America/Sao_Paulo";
/** Maior valor que cabe na coluna Decimal(10, 2). */
const MAX_AMOUNT = 99_999_999.99;
const MAX_NAME_LENGTH = 100;
const MIN_YEAR = 2000;
const MAX_YEARS_AHEAD = 5;
/**
 * Num erro inesperado a gravação pode ter acontecido (ex.: a conexão caiu logo
 * depois). "Tente novamente" faria o Claude duplicar a transação.
 */
const UNCERTAIN_CREATION_MESSAGE =
  "Erro inesperado: não dá para saber se a transação foi criada. Confira com listar_transacoes antes de tentar de novo.";
const DEFAULT_LIST_SIZE = 10;
const MAX_LIST_SIZE = 50;

const TYPE_LABELS = Object.fromEntries(
  TRANSACTION_TYPE_OPTIONS.map(({ value, label }) => [value, label]),
);

const describeOptions = (labels: Record<string, string>) =>
  Object.entries(labels)
    .map(([value, label]) => `${value} = ${label}`)
    .join("; ");

const isReasonableYear = (day: string) => {
  const year = Number(day.slice(0, 4));

  return year >= MIN_YEAR && year <= new Date().getFullYear() + MAX_YEARS_AHEAD;
};

const createTransactionInput = z.object({
  name: z
    .string()
    .trim()
    .min(1)
    .max(MAX_NAME_LENGTH)
    .describe('Nome curto da transação, ex.: "Cerveja no supermercado".'),
  amount: z
    .number()
    .positive()
    .max(MAX_AMOUNT)
    .multipleOf(0.01)
    .describe(
      "Valor total em reais. Em compra parcelada, a soma das parcelas.",
    ),
  type: z.enum(TransactionType).describe(describeOptions(TYPE_LABELS)),
  category: z
    .enum(TransactionCategory)
    .describe(describeOptions(TRANSACTION_CATEGORY_LABELS)),
  paymentMethod: z
    .enum(TransactionPaymentMethod)
    .describe(describeOptions(TRANSACTION_PAYMENT_METHOD_LABELS)),
  date: z.iso
    .date()
    .refine(isReasonableYear, "Ano fora do intervalo aceito.")
    .optional()
    .describe(
      "Data no formato AAAA-MM-DD. Omita quando for hoje: o servidor usa a data de São Paulo.",
    ),
  installments: z
    .number()
    .int()
    .min(1)
    .max(MAX_INSTALLMENTS)
    .default(1)
    .describe("Número de parcelas; só para despesa no cartão de crédito."),
});

const listTransactionsInput = z.object({
  limit: z.number().int().min(1).max(MAX_LIST_SIZE).default(DEFAULT_LIST_SIZE),
});

const formatDate = (date: Date) =>
  formatInTimeZone(date, USER_TIME_ZONE, "dd/MM/yyyy");

/** Meio-dia, para o dia não mudar entre o fuso do servidor e o do Brasil. */
const parseDay = (day: string) => {
  const [year, month, dayOfMonth] = day.split("-").map(Number);

  return occurrenceDate(year, month, dayOfMonth);
};

const toToolResult = (result: ActionResult<string>) => ({
  content: [
    {
      type: "text" as const,
      text: result.success ? result.data : result.error,
    },
  ],
  isError: !result.success,
});

const addTransaction = async (
  userId: string,
  { date, installments, ...fields }: z.infer<typeof createTransactionInput>,
) => {
  // O limite do plano grátis vale aqui também, como no site.
  if (!(await canUserIdAddTransaction(userId))) {
    throw new ActionError(FREE_PLAN_LIMIT_MESSAGE);
  }

  const data = {
    ...fields,
    date: parseDay(
      date ?? formatInTimeZone(new Date(), USER_TIME_ZONE, "yyyy-MM-dd"),
    ),
  };

  await createTransaction(userId, data, installments);

  const alert = await getBudgetAlert(userId, data);

  return [
    `Transação criada: ${data.name}`,
    `Valor: ${formatCurrency(data.amount)}${installments > 1 ? ` em ${installments}x` : ""}`,
    `Data: ${formatDate(data.date)}`,
    `Tipo: ${TYPE_LABELS[data.type]}`,
    `Categoria: ${TRANSACTION_CATEGORY_LABELS[data.category]}`,
    `Pagamento: ${TRANSACTION_PAYMENT_METHOD_LABELS[data.paymentMethod]}`,
    ...(alert
      ? [
          `Aviso: ${TRANSACTION_CATEGORY_LABELS[alert.category]} passou do orçamento do mês (${formatCurrency(alert.spent)} de ${formatCurrency(alert.budget)}).`,
        ]
      : []),
  ].join("\n");
};

const listTransactions = async (userId: string, limit: number) => {
  const transactions = await db.transaction.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take: limit,
  });

  if (transactions.length === 0) return "Nenhuma transação cadastrada.";

  return transactions
    .map((transaction) =>
      [
        formatDate(transaction.date),
        transaction.name,
        formatCurrency(Number(transaction.amount)),
        TYPE_LABELS[transaction.type],
        TRANSACTION_CATEGORY_LABELS[transaction.category],
        TRANSACTION_PAYMENT_METHOD_LABELS[transaction.paymentMethod],
      ].join(" | "),
    )
    .join("\n");
};

/** Servidor MCP preso a um único usuário: o dono da chave. */
export const createFinanceMcpServer = (userId: string) => {
  const server = new McpServer(
    { name: "finance-ai", version: "1.0.0" },
    // As ferramentas são fixas: sem isto o servidor anuncia avisos de mudança
    // que nunca envia, e um cliente inscrito seguraria a função aberta.
    { capabilities: { tools: { listChanged: false } } },
  );

  server.registerTool(
    "criar_transacao",
    {
      title: "Criar transação",
      description:
        "Cria uma transação na conta do usuário no Finance AI. Se o valor ou a forma de pagamento não foi dito, pergunte antes de criar; a categoria pode ser deduzida. Se a chamada falhar com erro inesperado ou sem resposta, use listar_transacoes antes de repetir, para não duplicar.",
      inputSchema: createTransactionInput,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async (input) => {
      const result = await runAction(() => addTransaction(userId, input));

      return toToolResult(
        !result.success && result.error === UNEXPECTED_ERROR_MESSAGE
          ? { success: false, error: UNCERTAIN_CREATION_MESSAGE }
          : result,
      );
    },
  );

  server.registerTool(
    "listar_transacoes",
    {
      title: "Listar últimas transações",
      description:
        "Lista as transações cadastradas mais recentemente no Finance AI, da mais nova para a mais antiga. Não altera nada.",
      inputSchema: listTransactionsInput,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ limit }) =>
      toToolResult(await runAction(() => listTransactions(userId, limit))),
  );

  return server;
};
