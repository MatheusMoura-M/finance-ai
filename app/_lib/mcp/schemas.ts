import {
  TRANSACTION_CATEGORY_LABELS,
  TRANSACTION_PAYMENT_METHOD_LABELS,
} from "@/app/_constants/transactions";
import { MAX_INSTALLMENTS } from "@/app/_lib/installments/split";
import {
  TransactionCategory,
  TransactionPaymentMethod,
  TransactionType,
} from "@prisma/client";
import { z } from "zod";
import { TYPE_LABELS } from "./format";

/** Maior valor que cabe na coluna Decimal(10, 2). */
const MAX_AMOUNT = 99_999_999.99;
const MAX_NAME_LENGTH = 100;
const MIN_YEAR = 2000;
const MAX_YEARS_AHEAD = 5;
const DEFAULT_LIST_SIZE = 10;
const MAX_LIST_SIZE = 50;

const describeOptions = (labels: Record<string, string>) =>
  Object.entries(labels)
    .map(([value, label]) => `${value} = ${label}`)
    .join("; ");

/** Serve para "AAAA-MM-DD" e "AAAA-MM". */
const isReasonableYear = (day: string) => {
  const year = Number(day.slice(0, 4));

  return year >= MIN_YEAR && year <= new Date().getFullYear() + MAX_YEARS_AHEAD;
};

const YEAR_MESSAGE = "Ano fora do intervalo aceito.";

const day = z.iso.date().refine(isReasonableYear, YEAR_MESSAGE);

const month = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Use o formato AAAA-MM.")
  .refine(isReasonableYear, YEAR_MESSAGE);

const amount = z.number().positive().max(MAX_AMOUNT).multipleOf(0.01);

const dayOfMonth = z.number().int().min(1).max(31);

const fields = {
  name: z
    .string()
    .trim()
    .min(1)
    .max(MAX_NAME_LENGTH)
    .describe('Nome curto, ex.: "Cerveja no supermercado".'),
  amount: amount.describe("Valor em reais."),
  type: z.enum(TransactionType).describe(describeOptions(TYPE_LABELS)),
  category: z
    .enum(TransactionCategory)
    .describe(describeOptions(TRANSACTION_CATEGORY_LABELS)),
  paymentMethod: z
    .enum(TransactionPaymentMethod)
    .describe(describeOptions(TRANSACTION_PAYMENT_METHOD_LABELS)),
};

const allowDuplicate = z
  .boolean()
  .default(false)
  .describe(
    "Só use true depois que o usuário confirmar que não é repetição de algo já cadastrado.",
  );

export const createTransactionInput = z.object({
  ...fields,
  amount: amount.describe(
    "Valor total em reais. Em compra parcelada, a soma das parcelas.",
  ),
  date: day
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
  allowDuplicate,
});

export const listTransactionsInput = z.object({
  search: z
    .string()
    .trim()
    .min(1)
    .max(MAX_NAME_LENGTH)
    .optional()
    .describe("Parte do nome; ignora acentos e maiúsculas."),
  month: month.optional().describe("Só as transações deste mês (AAAA-MM)."),
  category: z.enum(TransactionCategory).optional(),
  limit: z.number().int().min(1).max(MAX_LIST_SIZE).default(DEFAULT_LIST_SIZE),
});

export const updateTransactionInput = z
  .object({
    ...fields,
    date: day.describe("Data no formato AAAA-MM-DD."),
  })
  .partial()
  .extend({
    id: z.uuid().describe("ID mostrado por listar_transacoes."),
  });

export const deleteTransactionInput = z.object({
  id: z.uuid().describe("ID mostrado por listar_transacoes."),
  scope: z
    .enum(["single", "allInstallments"])
    .default("single")
    .describe(
      "Em compra parcelada: single apaga só esta parcela; allInstallments apaga todas.",
    ),
});

export const monthSummaryInput = z.object({
  month: month
    .optional()
    .describe("Mês no formato AAAA-MM; omita para o atual."),
});

export const createRecurringInput = z.object({
  ...fields,
  date: day.describe(
    "Data da primeira cobrança (AAAA-MM-DD). O dia dela se repete todo mês; em mês mais curto, vale o último dia.",
  ),
  allowDuplicate,
});

export const updateRecurringInput = z
  .object({ ...fields, dayOfMonth })
  .partial()
  .extend({ id: z.uuid().describe("ID mostrado por listar_contas_fixas.") });

export const deleteRecurringInput = z.object({
  id: z.uuid().describe("ID mostrado por listar_contas_fixas."),
});
