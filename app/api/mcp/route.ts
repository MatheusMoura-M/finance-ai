import { authenticateMcpRequest } from "@/app/_lib/mcp/auth";
import { createFinanceMcpServer } from "@/app/_lib/mcp/server";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { NextResponse } from "next/server";

/**
 * Conector do Claude (MCP): cria e lista transações por conversa. Protegido
 * por uma chave pessoal (MCP_API_KEY) que só acessa a conta de MCP_USER_ID.
 */

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 30;

const handler = async (request: Request) => {
  const auth = authenticateMcpRequest(request);

  // Fechada por padrão, como /api/keepalive.
  if (auth.status === "not-configured") {
    console.error(
      "[mcp] MCP_API_KEY (mínimo de 32 caracteres) ou MCP_USER_ID não configurado: rota bloqueada.",
    );

    return NextResponse.json(
      { error: "conector não configurado" },
      { status: 503 },
    );
  }

  if (auth.status === "unauthorized") {
    return NextResponse.json(
      { error: "unauthorized" },
      { status: 401, headers: { "WWW-Authenticate": "Bearer" } },
    );
  }

  // Sem estado: um servidor novo por requisição, já preso ao dono da chave.
  return createMcpHandler(() => createFinanceMcpServer(auth.userId), {
    onerror: (error) => console.error("[mcp]", error),
  }).fetch(request);
};

export { handler as DELETE, handler as GET, handler as POST };
