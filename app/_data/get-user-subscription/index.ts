import { auth, clerkClient } from "@clerk/nextjs/server";
import { cache } from "react";

/**
 * Plano de um usuário já identificado, lido do Clerk. Só para quem não tem a
 * sessão do site (conector do Claude): o `userId` nunca pode vir do cliente.
 */
export const getSubscriptionByUserId = cache(async (userId: string) => {
  const client = await clerkClient();
  const user = await client.users.getUser(userId);

  const stripeCustomerId = user.privateMetadata.stripeCustomerId;

  return {
    userId,
    hasPremiumPlan: user.publicMetadata.subscriptionPlan === "premium",
    stripeCustomerId:
      typeof stripeCustomerId === "string" ? stripeCustomerId : null,
  };
});

/**
 * Plano do usuário logado, lido do Clerk.
 *
 * Envolto em `cache` do React: várias chamadas no mesmo request (página,
 * `canUserAddTransaction`, actions) fazem uma única ida ao Clerk.
 * Só para uso no servidor — `stripeCustomerId` não deve ir para o cliente.
 */
export const getUserSubscription = cache(async () => {
  const { userId } = await auth();

  if (!userId) {
    throw new Error("Unauthorized");
  }

  return getSubscriptionByUserId(userId);
});
