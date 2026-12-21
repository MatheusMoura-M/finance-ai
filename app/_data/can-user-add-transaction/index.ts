import { auth } from "@clerk/nextjs/server";
import { countCurrentMonthTransactions } from "../get-month-transactions";
import { getSubscriptionByUserId } from "../get-user-subscription";

export const FREE_PLAN_MONTHLY_TRANSACTIONS_LIMIT = 10;

export const canUserIdAddTransaction = async (userId: string) => {
  const { hasPremiumPlan } = await getSubscriptionByUserId(userId);

  if (hasPremiumPlan) {
    return true;
  }

  const currentMonthTransactions = await countCurrentMonthTransactions(userId);

  return currentMonthTransactions < FREE_PLAN_MONTHLY_TRANSACTIONS_LIMIT;
};

/** O mesmo, para o usuário logado. */
export const canUserAddTransaction = async () => {
  const { userId } = await auth();

  if (!userId) {
    throw new Error("Unauthorized");
  }

  return await canUserIdAddTransaction(userId);
};
