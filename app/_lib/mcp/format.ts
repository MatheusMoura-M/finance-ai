import {
  TRANSACTION_CATEGORY_LABELS,
  TRANSACTION_PAYMENT_METHOD_LABELS,
  TRANSACTION_TYPE_OPTIONS,
} from "@/app/_constants/transactions";
import { BudgetAlert } from "@/app/_lib/budgets/alert";
import { occurrenceDate } from "@/app/_lib/recurring/occurrences";
import { formatCurrency } from "@/app/_utils/currency";
import {
  TransactionCategory,
  TransactionPaymentMethod,
  TransactionType,
} from "@prisma/client";
import { formatInTimeZone } from "date-fns-tz";

export const USER_TIME_ZONE = "America/Sao_Paulo";

export const TYPE_LABELS = Object.fromEntries(
  TRANSACTION_TYPE_OPTIONS.map(({ value, label }) => [value, label]),
);

export interface TransactionFields {
  name: string;
  /** Number ou Decimal do Prisma. */
  amount: unknown;
  type: TransactionType;
  category: TransactionCategory;
  paymentMethod: TransactionPaymentMethod;
}

export const formatDate = (date: Date) =>
  formatInTimeZone(date, USER_TIME_ZONE, "dd/MM/yyyy");

/** Dia de hoje em São Paulo (AAAA-MM-DD). */
export const todayInSaoPaulo = () =>
  formatInTimeZone(new Date(), USER_TIME_ZONE, "yyyy-MM-dd");

/** Meio-dia, para o dia não mudar entre o fuso do servidor e o do Brasil. */
export const parseDay = (day: string) => {
  const [year, month, dayOfMonth] = day.split("-").map(Number);

  return occurrenceDate(year, month, dayOfMonth);
};

/** Aviso para quando as contas fixas do mês não puderam ser lançadas. */
export const RECURRING_FAILED_WARNING =
  "Aviso: não consegui lançar as contas fixas agora; pode faltar alguma aqui.";

/** Nome | valor | tipo | categoria | pagamento, numa linha só. */
export const formatFields = (item: TransactionFields) =>
  [
    // Nomes importados de extrato podem ter quebra de linha.
    item.name.replace(/\s+/g, " "),
    formatCurrency(Number(item.amount)),
    TYPE_LABELS[item.type],
    TRANSACTION_CATEGORY_LABELS[item.category],
    TRANSACTION_PAYMENT_METHOD_LABELS[item.paymentMethod],
  ].join(" | ");

export const formatTransaction = (item: TransactionFields & { date: Date }) =>
  `${formatDate(item.date)} | ${formatFields(item)}`;

export const formatBudgetAlert = (alert: BudgetAlert | null) =>
  alert
    ? [
        `Aviso: ${TRANSACTION_CATEGORY_LABELS[alert.category]} passou do orçamento do mês (${formatCurrency(alert.spent)} de ${formatCurrency(alert.budget)}).`,
      ]
    : [];
