import { db } from "@/app/_lib/prisma";
import { NewTransaction } from "@/app/_lib/transactions/create";
import { generateDueRecurringTransactions } from "./generate";

export const RECURRING_PREMIUM_MESSAGE =
  "Repetir todo mês é um recurso do Plano Premium.";

/**
 * Cria a recorrência já com a transação da primeira data ligada a ela. Usada
 * pelo site e pelo conector: quem chama já conferiu que o plano é Premium.
 */
export const createRecurringTransaction = async (
  userId: string,
  data: NewTransaction,
) => {
  await db.recurringTransaction.create({
    data: {
      userId,
      name: data.name,
      type: data.type,
      amount: data.amount,
      category: data.category,
      paymentMethod: data.paymentMethod,
      dayOfMonth: data.date.getDate(),
      startDate: data.date,
      lastGeneratedAt: data.date,
      transactions: { create: { ...data, userId } },
    },
  });

  // Se a data informada for de um mês passado, preenche até o mês atual.
  await generateDueRecurringTransactions(userId);
};
