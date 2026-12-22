import {
  ActionResult,
  UNEXPECTED_ERROR_MESSAGE,
  runAction,
} from "@/app/_lib/action-result";
import { McpServer } from "@modelcontextprotocol/server";
import {
  addRecurring,
  listRecurring,
  stopRecurring,
  updateRecurring,
} from "./recurring";
import {
  createRecurringInput,
  createTransactionInput,
  deleteRecurringInput,
  deleteTransactionInput,
  listTransactionsInput,
  monthSummaryInput,
  updateRecurringInput,
  updateTransactionInput,
} from "./schemas";
import { getMonthSummary } from "./summary";
import {
  addTransaction,
  listTransactions,
  removeTransaction,
  updateTransaction,
} from "./transactions";

/**
 * Num erro inesperado a gravação pode ter acontecido (ex.: a conexão caiu logo
 * depois). "Tente novamente" faria o Claude repetir a alteração.
 */
const UNCERTAIN_CHANGE_MESSAGE =
  "Erro inesperado: não dá para saber se a alteração foi feita. Confira com listar_transacoes ou listar_contas_fixas antes de tentar de novo.";

/** Cria algo novo: repetir a chamada pode duplicar. */
const CREATES = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
};

/** Muda ou apaga algo que já existe. */
const CHANGES = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: true,
  openWorldHint: false,
};

/**
 * Consulta. Não é "só leitura" porque antes lança as contas fixas vencidas,
 * como o site faz ao abrir; repetir não lança de novo.
 */
const READS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

const toToolResult = (result: ActionResult<string>) => ({
  content: [
    {
      type: "text" as const,
      text: result.success ? result.data : result.error,
    },
  ],
  isError: !result.success,
});

const runQuery = async (action: () => Promise<string>) =>
  toToolResult(await runAction(action));

const runChange = async (action: () => Promise<string>) => {
  const result = await runAction(action);

  return toToolResult(
    !result.success && result.error === UNEXPECTED_ERROR_MESSAGE
      ? { success: false, error: UNCERTAIN_CHANGE_MESSAGE }
      : result,
  );
};

/** Servidor MCP preso a um único usuário: o dono da chave. */
export const createFinanceMcpServer = (userId: string) => {
  const server = new McpServer(
    { name: "finance-ai", version: "1.1.0" },
    // As ferramentas são fixas: sem isto o servidor anuncia avisos de mudança
    // que nunca envia, e um cliente inscrito seguraria a função aberta.
    { capabilities: { tools: { listChanged: false } } },
  );

  server.registerTool(
    "criar_transacao",
    {
      title: "Criar transação",
      description:
        "Cria uma transação na conta do usuário no Finance AI. Se o valor ou a forma de pagamento não foi dito, pergunte antes de criar; a categoria pode ser deduzida. Para algo que se repete todo mês, use criar_conta_fixa. Se a chamada falhar com erro inesperado ou sem resposta, use listar_transacoes antes de repetir, para não duplicar.",
      inputSchema: createTransactionInput,
      annotations: CREATES,
    },
    (input) => runChange(() => addTransaction(userId, input)),
  );

  server.registerTool(
    "listar_transacoes",
    {
      title: "Listar transações",
      description:
        "Lista transações do Finance AI, da cadastrada por último para a mais antiga, com o id de cada uma. Filtra por nome, mês e categoria. Para totais do mês, use resumo_do_mes. Antes de listar, lança as contas fixas que já venceram no mês, como o site faz ao abrir.",
      inputSchema: listTransactionsInput,
      annotations: READS,
    },
    (input) => runQuery(() => listTransactions(userId, input)),
  );

  server.registerTool(
    "corrigir_transacao",
    {
      title: "Corrigir transação",
      description:
        "Muda só os campos informados de uma transação existente. Ache o id com listar_transacoes; se mais de uma combinar com o pedido, pergunte qual é.",
      inputSchema: updateTransactionInput,
      annotations: CHANGES,
    },
    (input) => runChange(() => updateTransaction(userId, input)),
  );

  server.registerTool(
    "apagar_transacao",
    {
      title: "Apagar transação",
      description:
        "Apaga uma transação de vez; não dá para desfazer. Antes, ache o id com listar_transacoes, mostre nome, valor e data ao usuário e espere a confirmação. Em compra parcelada, pergunte se é só a parcela ou todas.",
      inputSchema: deleteTransactionInput,
      annotations: CHANGES,
    },
    (input) => runChange(() => removeTransaction(userId, input)),
  );

  server.registerTool(
    "resumo_do_mes",
    {
      title: "Resumo do mês",
      description:
        "Receitas, despesas, investimentos e saldo de um mês, com o gasto de cada categoria e quanto falta do orçamento. Conta tudo o que está cadastrado no mês, inclusive com data futura. Antes de somar, lança as contas fixas que já venceram no mês, como o site faz ao abrir.",
      inputSchema: monthSummaryInput,
      annotations: READS,
    },
    (input) => runQuery(() => getMonthSummary(userId, input)),
  );

  server.registerTool(
    "criar_conta_fixa",
    {
      title: "Criar conta fixa",
      description:
        "Cadastra algo que se repete todo mês, como aluguel, salário ou assinatura (só Plano Premium). Já lança a primeira data; se ela for de meses atrás (até 24), lança também os meses até o atual. Se não ficou claro a partir de quando vale, pergunte.",
      inputSchema: createRecurringInput,
      annotations: CREATES,
    },
    (input) => runChange(() => addRecurring(userId, input)),
  );

  server.registerTool(
    "listar_contas_fixas",
    {
      title: "Listar contas fixas",
      description:
        "Lista o que se repete todo mês, com o id de cada conta fixa.",
      annotations: READS,
    },
    () => runQuery(() => listRecurring(userId)),
  );

  server.registerTool(
    "corrigir_conta_fixa",
    {
      title: "Corrigir conta fixa",
      description:
        "Muda só os campos informados de uma conta fixa, valendo para os próximos meses. Ache o id com listar_contas_fixas.",
      inputSchema: updateRecurringInput,
      annotations: CHANGES,
    },
    (input) => runChange(() => updateRecurring(userId, input)),
  );

  server.registerTool(
    "parar_conta_fixa",
    {
      title: "Parar conta fixa",
      description:
        "Encerra uma conta fixa: ela deixa de ser lançada nos próximos meses e o que já foi lançado continua. Ache o id com listar_contas_fixas e confirme com o usuário antes.",
      inputSchema: deleteRecurringInput,
      annotations: CHANGES,
    },
    (input) => runChange(() => stopRecurring(userId, input)),
  );

  return server;
};
