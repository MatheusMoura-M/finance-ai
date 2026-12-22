"use server";

import { ActionError, runAction } from "@/app/_lib/action-result";
import { deleteUserTransaction } from "@/app/_lib/transactions/delete";
import { auth } from "@clerk/nextjs/server";
import { revalidatePath } from "next/cache";
import { DeleteTransactionSchema, deleteTransactionsSchema } from "./schema";

export const deleteTransaction = async (params: DeleteTransactionSchema) =>
  runAction(async () => {
    const { transactionId, scope } = deleteTransactionsSchema.parse(params);

    const { userId } = await auth();

    if (!userId) {
      throw new ActionError("Você precisa estar logado.");
    }

    const deleted = await deleteUserTransaction(userId, transactionId, scope);

    revalidatePath("/transactions");
    revalidatePath("/");

    return { deleted };
  });
