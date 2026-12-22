import { canUserIdAddTransaction } from "@/app/_data/can-user-add-transaction";
import { ensureRecurringTransactionsByUserId } from "@/app/_data/ensure-recurring-transactions";
import {
  buildTransactionsWhere,
  normalizeSearchText,
} from "@/app/_data/get-transactions/where";
import { ActionError } from "@/app/_lib/action-result";
import { getBudgetAlert } from "@/app/_lib/budgets/alert";
import { buildInstallments } from "@/app/_lib/installments/split";
import { db } from "@/app/_lib/prisma";
import {
  FREE_PLAN_LIMIT_MESSAGE,
  NewTransaction,
  createTransaction,
} from "@/app/_lib/transactions/create";
import { deleteUserTransaction } from "@/app/_lib/transactions/delete";
import { getMonthDateRange } from "@/app/_utils/date";
import { Prisma } from "@prisma/client";
import { addDays, addSeconds } from "date-fns";
import { formatInTimeZone, fromZonedTime } from "date-fns-tz";
import { z } from "zod";
import {
  RECURRING_FAILED_WARNING,
  USER_TIME_ZONE,
  formatBudgetAlert,
  formatTransaction,
  parseDay,
  todayInSaoPaulo,
} from "./format";
import {
  createTransactionInput,
  deleteTransactionInput,
  listTransactionsInput,
  updateTransactionInput,
} from "./schemas";

const NOT_FOUND_MESSAGE = "Transação não encontrada.";

/** Transação já cadastrada com mesmo nome, valor, tipo e dia (de São Paulo). */
const findDuplicate = async (
  userId: string,
  { name, amount, type, date }: NewTransaction,
) => {
  const day = formatInTimeZone(date, USER_TIME_ZONE, "yyyy-MM-dd");
  const dayStart = fromZonedTime(`${day}T00:00:00`, USER_TIME_ZONE);

  const candidates = await db.transaction.findMany({
    where: {
      userId,
      amount,
      type,
      date: { gte: dayStart, lt: addDays(dayStart, 1) },
    },
  });

  return candidates.find(
    (candidate) =>
      normalizeSearchText(candidate.name) === normalizeSearchText(name),
  );
};

export const addTransaction = async (
  userId: string,
  {
    date,
    installments,
    allowDuplicate,
    ...fields
  }: z.infer<typeof createTransactionInput>,
) => {
  // O limite do plano grátis vale aqui também, como no site.
  if (!(await canUserIdAddTransaction(userId))) {
    throw new ActionError(FREE_PLAN_LIMIT_MESSAGE);
  }

  const data = { ...fields, date: parseDay(date ?? todayInSaoPaulo()) };

  if (!allowDuplicate) {
    // Lança antes as contas fixas do mês: a compra pode ser uma delas.
    await ensureRecurringTransactionsByUserId(userId);

    // Compra parcelada é gravada por parcela: compara com a primeira.
    const [first] =
      installments > 1
        ? buildInstallments({
            name: data.name,
            total: data.amount,
            count: installments,
            firstDate: data.date,
          })
        : [data];
    const duplicate = await findDuplicate(userId, { ...data, ...first });

    if (duplicate) {
      throw new ActionError(
        `Nada foi criado: já existe uma transação igual (${formatTransaction(duplicate)}). Pergunte ao usuário se é outra compra; se for, chame de novo com allowDuplicate = true.`,
      );
    }
  }

  await createTransaction(userId, data, installments);

  return [
    `Transação criada: ${formatTransaction(data)}`,
    ...(installments > 1 ? [`Parcelada em ${installments}x.`] : []),
    ...formatBudgetAlert(await getBudgetAlert(userId, data)),
  ].join("\n");
};

export const listTransactions = async (
  userId: string,
  { search, month, category, limit }: z.infer<typeof listTransactionsInput>,
) => {
  const recurringOk = await ensureRecurringTransactionsByUserId(userId);
  const warnings = recurringOk ? [] : [RECURRING_FAILED_WARNING];

  const { where } = await buildTransactionsWhere(userId, {
    name: search ?? "",
    type: [],
    category: category ? [category] : [],
    paymentMethod: [],
  });
  const [year, monthNumber] = month?.split("-").map(Number) ?? [];

  const rows = await db.transaction.findMany({
    where: {
      ...where,
      ...(month && { date: getMonthDateRange(monthNumber, year) }),
    },
    orderBy: { createdAt: "desc" },
    // Uma a mais, para saber se a lista foi cortada.
    take: limit + 1,
  });
  const transactions = rows.slice(0, limit);

  if (transactions.length === 0) {
    return ["Nenhuma transação encontrada.", ...warnings].join("\n");
  }

  return [
    ...transactions.map((transaction) =>
      [
        formatTransaction(transaction),
        ...(transaction.installmentGroupId ? ["parcelada"] : []),
        `id: ${transaction.id}`,
      ].join(" | "),
    ),
    ...(rows.length > limit
      ? [
          `Lista cortada em ${limit}: há mais transações. Não some nem escolha por esta lista; filtre por nome, mês ou categoria, ou aumente o limit.`,
        ]
      : []),
    ...warnings,
  ].join("\n");
};

/**
 * Um segundo depois do horário das contas fixas: se a correção cair no dia em
 * que a mesma conta será lançada, as duas datas iguais fariam o lançamento do
 * mês ser descartado como repetido.
 */
const parseCorrectedDay = (day: string) => addSeconds(parseDay(day), 1);

const isUniqueViolation = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError &&
  error.code === "P2002";

export const updateTransaction = async (
  userId: string,
  { id, date, ...fields }: z.infer<typeof updateTransactionInput>,
) => {
  const data = { ...fields, ...(date && { date: parseCorrectedDay(date) }) };

  if (Object.values(data).every((value) => value === undefined)) {
    throw new ActionError("Informe o que corrigir na transação.");
  }

  const previous = await db.transaction.findFirst({ where: { id, userId } });

  if (!previous) throw new ActionError(NOT_FOUND_MESSAGE);

  try {
    // updateMany com userId garante que só o dono consegue editar a transação.
    await db.transaction.updateMany({ where: { id, userId }, data });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new ActionError(
        "Nada mudou: essa conta fixa já tem um lançamento corrigido para esse dia.",
      );
    }
    throw error;
  }

  const updated = await db.transaction.findFirst({ where: { id, userId } });

  if (!updated) throw new ActionError(NOT_FOUND_MESSAGE);

  return [
    "Transação corrigida.",
    `Antes: ${formatTransaction(previous)}`,
    `Agora: ${formatTransaction(updated)}`,
    ...(updated.installmentGroupId
      ? ["Só esta parcela mudou; as outras continuam iguais."]
      : []),
    ...formatBudgetAlert(await getBudgetAlert(userId, updated)),
  ].join("\n");
};

export const removeTransaction = async (
  userId: string,
  { id, scope }: z.infer<typeof deleteTransactionInput>,
) => {
  const transaction = await db.transaction.findFirst({ where: { id, userId } });

  if (!transaction) throw new ActionError(NOT_FOUND_MESSAGE);

  const { installmentGroupId, recurringTransactionId } = transaction;

  // Guarda tudo o que será apagado, para a conversa ficar com o registro.
  const removed =
    scope === "allInstallments" && installmentGroupId
      ? await db.transaction.findMany({
          where: { userId, installmentGroupId },
          orderBy: { date: "asc" },
        })
      : [transaction];

  const deleted = await deleteUserTransaction(userId, id, scope);

  return [
    deleted > 1 ? `${deleted} parcelas apagadas:` : "Transação apagada:",
    ...removed.map(formatTransaction),
    ...(scope === "single" && installmentGroupId
      ? ["As outras parcelas desta compra continuam na conta."]
      : []),
    ...(recurringTransactionId
      ? [
          "Ela veio de uma conta fixa, que continua valendo nos próximos meses. Para encerrar, use parar_conta_fixa.",
        ]
      : []),
  ].join("\n");
};
