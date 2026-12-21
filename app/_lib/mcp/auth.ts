import { createHash, timingSafeEqual } from "node:crypto";

/** Chave curta demais é tratada como não configurada. */
export const MIN_API_KEY_LENGTH = 32;

export type McpAuthResult =
  | { status: "ok"; userId: string }
  | { status: "unauthorized" }
  | { status: "not-configured" };

const sha256 = (value: string) => createHash("sha256").update(value).digest();

/**
 * Confere a chave pessoal do conector. O dono vem só da variável de ambiente:
 * nada que o cliente envie escolhe de quem são as transações.
 */
export const authenticateMcpRequest = (request: Request): McpAuthResult => {
  const apiKey = process.env.MCP_API_KEY;
  const userId = process.env.MCP_USER_ID;

  if (!apiKey || apiKey.length < MIN_API_KEY_LENGTH || !userId) {
    return { status: "not-configured" };
  }

  const token = /^Bearer (.+)$/i.exec(
    request.headers.get("authorization") ?? "",
  )?.[1];

  // Compara os hashes (mesmo tamanho) em tempo constante, para a demora da
  // resposta não revelar partes da chave.
  if (!token || !timingSafeEqual(sha256(token), sha256(apiKey))) {
    return { status: "unauthorized" };
  }

  return { status: "ok", userId };
};
