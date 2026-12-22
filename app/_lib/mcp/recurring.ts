import { ensureRecurringTransactionsByUserId } from "@/app/_data/ensure-recurring-transactions";
import { normalizeSearchText } from "@/app/_data/get-transactions/where";
import { getSubscriptionByUserId } from "@/app/_data/get-user-subscription";
import { ActionError } from "@/app/_lib/action-result";
import { getBudgetAlert } from "@/app/_lib/budgets/alert";
import { db } from "@/app/_lib/prisma";
import { MAX_OCCURRENCES_PER_RUN } from "@/app/_lib/recurring/occurrences";
import {
  RECURRING_PREMIUM_MESSAGE,
  createRecurringTransaction,
} from "@/app/_lib/recurring/create";
import { differenceInCalendarMonths, startOfDay } from "date-fns";
import { z } from "zod";
import {
  RECURRING_FAILED_WARNING,
  TransactionFields,
  formatBudgetAlert,
  formatFields,
  formatTransaction,
  parseDay,
} from "./format";
import {
  createRecurringInput,
  deleteRecurringInput,
  updateRecurringInput,
} from "./schemas";

const NOT_FOUND_MESSAGE = "Conta fixa não encontrada.";

const formatRecurring = (item: TransactionFields & { dayOfMonth: number }) =>
  `Todo dia ${item.dayOfMonth} | ${formatFields(item)}`;

export const addRecurring = async (
  userId: string,
  { date, allowDuplicate, ...fields }: z.infer<typeof createRecurringInput>,
) => {
  const { hasPremiumPlan } = await getSubscriptionByUserId(userId);

  if (!hasPremiumPlan) throw new ActionError(RECURRING_PREMIUM_MESSAGE);

  const data = { ...fields, date: parseDay(date) };
  const monthsBehind = differenceInCalendarMonths(new Date(), data.date);

  // O gerador lança no máximo isso por vez; mais antigo deixaria um buraco.
  if (monthsBehind > MAX_OCCURRENCES_PER_RUN) {
    throw new ActionError(
      `Nada foi criado: a primeira data pode ser de no máximo ${MAX_OCCURRENCES_PER_RUN} meses atrás.`,
    );
  }

  if (!allowDuplicate) {
    const name = normalizeSearchText(fields.name);
    const recurrences = await db.recurringTransaction.findMany({
      where: { userId, type: fields.type },
    });
    const duplicate = recurrences.find(
      (recurrence) => normalizeSearchText(recurrence.name) === name,
    );

    if (duplicate) {
      throw new ActionError(
        `Nada foi criado: já existe uma conta fixa com esse nome (${formatRecurring(duplicate)} | id: ${duplicate.id}). Para mudar o valor ou o dia, use corrigir_conta_fixa; se for mesmo outra conta, confirme com o usuário e use allowDuplicate = true.`,
      );
    }

    // A conta fixa lança da primeira data em diante: o que já foi lançado à
    // mão nesse período entraria em dobro.
    const launched = await db.transaction.findMany({
      where: {
        userId,
        type: fields.type,
        date: { gte: startOfDay(data.date) },
      },
      orderBy: { date: "asc" },
    });
    const repeated = launched.filter(
      (transaction) => normalizeSearchText(transaction.name) === name,
    );

    if (repeated.length > 0) {
      throw new ActionError(
        `Nada foi criado: já há ${repeated.length} transação(ões) com esse nome a partir dessa data, e a conta fixa lançaria de novo. A mais recente: ${formatTransaction(repeated[repeated.length - 1])}. Sugira começar no mês seguinte a ela; se for mesmo outra cobrança, confirme com o usuário e use allowDuplicate = true.`,
      );
    }
  }

  await createRecurringTransaction(userId, data);

  return [
    `Conta fixa criada: ${formatRecurring({ ...data, dayOfMonth: data.date.getDate() })}`,
    monthsBehind > 0
      ? "Já foram lançadas a primeira data e as dos meses seguintes até o atual."
      : "A transação da primeira data já foi lançada.",
    ...formatBudgetAlert(await getBudgetAlert(userId, data)),
  ].join("\n");
};

export const listRecurring = async (userId: string) => {
  const recurringOk = await ensureRecurringTransactionsByUserId(userId);

  const [{ hasPremiumPlan }, recurrences] = await Promise.all([
    getSubscriptionByUserId(userId),
    db.recurringTransaction.findMany({
      where: { userId },
      orderBy: [{ dayOfMonth: "asc" }, { createdAt: "asc" }],
    }),
  ]);

  if (recurrences.length === 0) return "Nenhuma conta fixa cadastrada.";

  return [
    ...(hasPremiumPlan
      ? []
      : ["Contas fixas pausadas: só são lançadas no Plano Premium."]),
    ...recurrences.map(
      (recurrence) => `${formatRecurring(recurrence)} | id: ${recurrence.id}`,
    ),
    ...(recurringOk ? [] : [RECURRING_FAILED_WARNING]),
  ].join("\n");
};

export const updateRecurring = async (
  userId: string,
  { id, ...data }: z.infer<typeof updateRecurringInput>,
) => {
  if (Object.values(data).every((value) => value === undefined)) {
    throw new ActionError("Informe o que corrigir na conta fixa.");
  }

  const where = { id, userId };
  const previous = await db.recurringTransaction.findFirst({ where });

  if (!previous) throw new ActionError(NOT_FOUND_MESSAGE);

  await db.recurringTransaction.updateMany({ where, data });

  const updated = await db.recurringTransaction.findFirst({ where });

  if (!updated) throw new ActionError(NOT_FOUND_MESSAGE);

  return [
    "Conta fixa corrigida.",
    `Antes: ${formatRecurring(previous)}`,
    `Agora: ${formatRecurring(updated)}`,
    "Vale para os próximos meses. O que já foi lançado não mudou; para ajustar o mês atual, use corrigir_transacao.",
  ].join("\n");
};

export const stopRecurring = async (
  userId: string,
  { id }: z.infer<typeof deleteRecurringInput>,
) => {
  const recurrence = await db.recurringTransaction.findFirst({
    where: { id, userId },
  });
  const { count } = await db.recurringTransaction.deleteMany({
    where: { id, userId },
  });

  if (!recurrence || count === 0) throw new ActionError(NOT_FOUND_MESSAGE);

  return `Conta fixa encerrada: ${formatRecurring(recurrence)}\nO que já foi lançado continua na conta.`;
};
