"use server";

import { canUserAddTransaction } from "@/app/_data/can-user-add-transaction";
import { getUserSubscription } from "@/app/_data/get-user-subscription";
import { ActionError, runAction } from "@/app/_lib/action-result";
import { getBudgetAlert } from "@/app/_lib/budgets/alert";
import { db } from "@/app/_lib/prisma";
import {
  RECURRING_PREMIUM_MESSAGE,
  createRecurringTransaction,
} from "@/app/_lib/recurring/create";
import {
  FREE_PLAN_LIMIT_MESSAGE,
  createTransaction,
} from "@/app/_lib/transactions/create";
import { auth } from "@clerk/nextjs/server";
import {
  TransactionCategory,
  TransactionPaymentMethod,
  TransactionType,
} from "@prisma/client";
import { revalidatePath } from "next/cache";
import {
  addTransactionSchema,
  installmentsSchema,
  transactionIdSchema,
} from "./schema";

interface upsertTransactionProps {
  id?: string;
  name: string;
  amount: number;
  type: TransactionType;
  category: TransactionCategory;
  paymentMethod: TransactionPaymentMethod;
  date: Date;
  /** Só na criação: cria também uma recorrência mensal (Premium). */
  repeatMonthly?: boolean;
  /** Só na criação: divide o valor total em N parcelas mensais (cartão de crédito). */
  installments?: number;
}

export const upsertTransaction = async ({
  id,
  repeatMonthly = false,
  installments = 1,
  ...params
}: upsertTransactionProps) =>
  runAction(async () => {
    const transactionId = transactionIdSchema.parse(id);
    const data = addTransactionSchema.parse(params);
    const installmentCount = installmentsSchema.parse(installments);

    const { userId } = await auth();

    if (!userId) {
      throw new ActionError("Você precisa estar logado.");
    }

    if (transactionId) {
      // updateMany com userId garante que só o dono consegue editar a transação.
      const { count } = await db.transaction.updateMany({
        where: { id: transactionId, userId },
        data,
      });

      if (count === 0) {
        throw new ActionError("Transação não encontrada.");
      }
    } else {
      // O limite do plano grátis precisa valer no servidor, não só na interface.
      if (!(await canUserAddTransaction())) {
        throw new ActionError(FREE_PLAN_LIMIT_MESSAGE);
      }

      if (installmentCount > 1) {
        if (repeatMonthly) {
          throw new ActionError(
            "Uma compra parcelada não pode se repetir todo mês.",
          );
        }

        await createTransaction(userId, data, installmentCount);
      } else if (repeatMonthly) {
        const { hasPremiumPlan } = await getUserSubscription();

        if (!hasPremiumPlan) {
          throw new ActionError(RECURRING_PREMIUM_MESSAGE);
        }

        await createRecurringTransaction(userId, data);
      } else {
        await createTransaction(userId, data);
      }
    }

    revalidatePath("/transactions");
    revalidatePath("/");

    // Se a despesa fez a categoria passar do orçamento do mês, avisa na tela.
    return { budgetAlert: await getBudgetAlert(userId, data) };
  });
