import { FREE_PLAN_MONTHLY_TRANSACTIONS_LIMIT } from "@/app/_data/can-user-add-transaction";
import { ActionError } from "@/app/_lib/action-result";
import { buildInstallments } from "@/app/_lib/installments/split";
import { db } from "@/app/_lib/prisma";
import {
  TransactionCategory,
  TransactionPaymentMethod,
  TransactionType,
} from "@prisma/client";
import { randomUUID } from "node:crypto";

export const FREE_PLAN_LIMIT_MESSAGE = `Você atingiu o limite de ${FREE_PLAN_MONTHLY_TRANSACTIONS_LIMIT} transações deste mês. Assine o Premium para ter transações ilimitadas.`;

export interface NewTransaction {
  name: string;
  amount: number;
  type: TransactionType;
  category: TransactionCategory;
  paymentMethod: TransactionPaymentMethod;
  date: Date;
}

/**
 * Grava uma transação avulsa ou parcelada. Usada pelo site e pelo conector do
 * Claude: quem chama já validou os dados, o dono e o limite do plano.
 */
export const createTransaction = async (
  userId: string,
  data: NewTransaction,
  installments = 1,
) => {
  if (installments <= 1) {
    await db.transaction.create({ data: { ...data, userId } });
    return;
  }

  if (
    data.type !== TransactionType.EXPENSE ||
    data.paymentMethod !== TransactionPaymentMethod.CREDIT_CARD
  ) {
    throw new ActionError(
      "O parcelamento é só para despesas no cartão de crédito.",
    );
  }

  // Todas as parcelas de uma vez, ligadas pelo mesmo grupo. No limite do
  // plano grátis a compra conta como 1 (ver countCurrentMonthTransactions).
  const installmentGroupId = randomUUID();

  await db.transaction.createMany({
    data: buildInstallments({
      name: data.name,
      total: data.amount,
      count: installments,
      firstDate: data.date,
    }).map((installment) => ({
      ...data,
      ...installment,
      userId,
      installmentGroupId,
    })),
  });
};
