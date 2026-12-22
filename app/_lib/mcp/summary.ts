import { TRANSACTION_CATEGORY_LABELS } from "@/app/_constants/transactions";
import { ensureRecurringTransactionsByUserId } from "@/app/_data/ensure-recurring-transactions";
import { getDashboardByUserId } from "@/app/_data/get-dashboard";
import { getBudgetsForMonth } from "@/app/_lib/budgets/queries";
import { getBudgetStatus } from "@/app/_lib/budgets/resolve";
import { formatCurrency } from "@/app/_utils/currency";
import { TransactionCategory } from "@prisma/client";
import { z } from "zod";
import { RECURRING_FAILED_WARNING, todayInSaoPaulo } from "./format";
import { monthSummaryInput } from "./schemas";

const formatCategory = (
  category: TransactionCategory,
  spent: number,
  budget?: number,
) => {
  const label = `- ${TRANSACTION_CATEGORY_LABELS[category]}: ${formatCurrency(spent)}`;

  if (!budget) return `${label} (sem orçamento)`;

  const { percent, remaining } = getBudgetStatus(spent, budget);

  return `${label} de ${formatCurrency(budget)} (${percent}%), ${
    remaining < 0
      ? `passou ${formatCurrency(-remaining)}`
      : `restam ${formatCurrency(remaining)}`
  }`;
};

/** Os mesmos números da página inicial do site, em texto. */
export const getMonthSummary = async (
  userId: string,
  { month }: z.infer<typeof monthSummaryInput>,
) => {
  // Sem isto, quem só usa o conector ficaria sem as contas fixas do mês.
  const recurringOk = await ensureRecurringTransactionsByUserId(userId);

  const [yearText, monthText] = (month ?? todayInSaoPaulo()).split("-");
  const year = Number(yearText);

  const [dashboard, { effective: budgets }] = await Promise.all([
    getDashboardByUserId(userId, monthText, year),
    getBudgetsForMonth(userId, Number(monthText), year),
  ]);

  const spentByCategory = new Map(
    dashboard.totalExpensePerCategory.map(({ category, totalAmount }) => [
      category,
      totalAmount,
    ]),
  );
  // Inclui categorias com orçamento em que ainda não houve gasto.
  const categories = new Set([
    ...spentByCategory.keys(),
    ...(Object.keys(budgets) as TransactionCategory[]),
  ]);
  const { previousMonth } = dashboard;

  return [
    `Resumo de ${monthText}/${year}`,
    `Receitas: ${formatCurrency(dashboard.depositsTotal)}`,
    `Despesas: ${formatCurrency(dashboard.expensesTotal)} (mês anterior: ${formatCurrency(previousMonth.expensesTotal)})`,
    `Investimentos: ${formatCurrency(dashboard.investmentsTotal)}`,
    `Saldo: ${formatCurrency(dashboard.balance)}`,
    ...(categories.size > 0 ? ["Despesas por categoria:"] : []),
    ...[...categories].map((category) =>
      formatCategory(
        category,
        spentByCategory.get(category) ?? 0,
        budgets[category],
      ),
    ),
    ...(recurringOk ? [] : [RECURRING_FAILED_WARNING]),
  ].join("\n");
};
