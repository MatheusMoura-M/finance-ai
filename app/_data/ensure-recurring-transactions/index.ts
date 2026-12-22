import { getSubscriptionByUserId } from "@/app/_data/get-user-subscription";
import { auth } from "@clerk/nextjs/server";
import { generateDueRecurringTransactions } from "@/app/_lib/recurring/generate";

/**
 * Chamado ao abrir o dashboard e a página de transações, e pelo conector do
 * Claude antes de listar ou resumir: cria as transações
 * recorrentes que faltam até o mês atual. Só para Premium (sem o plano, as
 * recorrências ficam pausadas). Nunca impede a página de carregar: se falhar,
 * devolve false, para quem mostra totais poder avisar que falta algo.
 */
export const ensureRecurringTransactionsByUserId = async (
  userId: string,
): Promise<boolean> => {
  try {
    const { hasPremiumPlan } = await getSubscriptionByUserId(userId);

    if (hasPremiumPlan) await generateDueRecurringTransactions(userId);

    return true;
  } catch (error) {
    console.error("[recurring] falha ao gerar transações recorrentes:", error);
    return false;
  }
};

/** O mesmo, para o usuário logado. */
export const ensureRecurringTransactions = async () => {
  const { userId } = await auth();

  if (userId) await ensureRecurringTransactionsByUserId(userId);
};
