import { createHash, timingSafeEqual } from "node:crypto";

/** Chave curta demais é tratada como não configurada. */
export const MIN_API_KEY_LENGTH = 32;

/**
 * Uma chave por pessoa: MCP_API_KEY/MCP_USER_ID, MCP_API_KEY_2/MCP_USER_ID_2
 * e assim por diante. Nunca compartilhe a mesma chave entre pessoas.
 */
const ACCOUNT_SUFFIXES = ["", "_2", "_3"];

export type McpAuthResult =
  | { status: "ok"; userId: string }
  | { status: "unauthorized" }
  | { status: "not-configured" };

const sha256 = (value: string) => createHash("sha256").update(value).digest();

interface McpAccount {
  apiKey: string;
  /** Nulo quando a conta está mal configurada: a chave dela nunca é aceita. */
  userId: string | null;
}

/**
 * Lê os pares de chave e dono. Um par mal configurado não derruba os outros,
 * mas continua na lista para uma chave repetida nele ser percebida.
 */
const getAccounts = (): McpAccount[] => {
  const seenUserIds = new Set<string>();

  return ACCOUNT_SUFFIXES.flatMap((suffix): McpAccount[] => {
    const apiKey = process.env[`MCP_API_KEY${suffix}`]?.trim() ?? "";
    const userId = process.env[`MCP_USER_ID${suffix}`]?.trim() ?? "";

    if (!apiKey && !userId) return [];

    if (apiKey.length < MIN_API_KEY_LENGTH || !userId) {
      console.error(
        `[mcp] conta ignorada: confira MCP_API_KEY${suffix} (mínimo de ${MIN_API_KEY_LENGTH} caracteres) e MCP_USER_ID${suffix}.`,
      );
      return [{ apiKey, userId: null }];
    }

    // Dono repetido quase sempre é o ID de outra pessoa colado por engano.
    if (seenUserIds.has(userId)) {
      console.error(
        `[mcp] conta ignorada: MCP_USER_ID${suffix} repete o dono de outra chave.`,
      );
      return [{ apiKey, userId: null }];
    }

    seenUserIds.add(userId);

    return [{ apiKey, userId }];
  });
};

/**
 * Confere a chave pessoal do conector. O dono vem só das variáveis de
 * ambiente: nada que o cliente envie escolhe de quem são as transações.
 */
export const authenticateMcpRequest = (request: Request): McpAuthResult => {
  const accounts = getAccounts();

  if (!accounts.some(({ userId }) => userId)) {
    return { status: "not-configured" };
  }

  const token = /^Bearer (.+)$/i.exec(
    request.headers.get("authorization") ?? "",
  )?.[1];

  if (!token) return { status: "unauthorized" };

  // Compara os hashes (mesmo tamanho) em tempo constante, para a demora da
  // resposta não revelar partes da chave.
  const tokenHash = sha256(token);
  const matches = accounts.filter(({ apiKey }) =>
    timingSafeEqual(tokenHash, sha256(apiKey)),
  );

  // Chave repetida não diz de quem é: melhor recusar do que gravar na conta errada.
  if (matches.length > 1) {
    console.error("[mcp] a mesma chave está em mais de uma conta: recusada.");
    return { status: "unauthorized" };
  }

  const userId = matches[0]?.userId;

  return userId ? { status: "ok", userId } : { status: "unauthorized" };
};
