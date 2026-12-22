import { ActionError } from "@/app/_lib/action-result";
import { db } from "@/app/_lib/prisma";

export type DeleteScope = "single" | "allInstallments";

/**
 * Apaga uma transação do usuário, ou todas as parcelas da mesma compra.
 * Usada pelo site e pelo conector do Claude. Devolve quantas foram apagadas.
 */
export const deleteUserTransaction = async (
  userId: string,
  transactionId: string,
  scope: DeleteScope,
): Promise<number> => {
  let deleted: number;

  if (scope === "allInstallments") {
    // Busca o grupo pela própria transação do usuário, para nunca apagar
    // parcelas de outra pessoa.
    const transaction = await db.transaction.findFirst({
      where: { id: transactionId, userId },
      select: { installmentGroupId: true },
    });

    if (!transaction) {
      throw new ActionError("Transação não encontrada.");
    }

    if (!transaction.installmentGroupId) {
      throw new ActionError("Esta transação não é parcelada.");
    }

    ({ count: deleted } = await db.transaction.deleteMany({
      where: { userId, installmentGroupId: transaction.installmentGroupId },
    }));
  } else {
    // deleteMany com userId garante que só o dono consegue apagar a transação.
    ({ count: deleted } = await db.transaction.deleteMany({
      where: { id: transactionId, userId },
    }));
  }

  if (deleted === 0) {
    throw new ActionError("Transação não encontrada.");
  }

  return deleted;
};
