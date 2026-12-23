// src/expedicoes/acessoApp/acessoApp.ts
// -----------------------------------------------------------------------------
// Peças PURAS do "acesso ao app do viajante" visto pela equipe (0487, 03/12/2026).
// Sem React nem banco — testes em tests/expedicoes/acessoApp.test.ts.
//
// Modelo (supabase/migrations/0487_app_acesso_venda_consolidada.sql):
//   · venda consolidada → cada viajante da venda ganha um ACESSO (app_viajante_acessos)
//     e entra na fila da boas-vindas (pendente; o envio está desligado);
//   · venda cancelada / pessoa removida → o acesso daquela venda cai;
//   · "Copiar link" → api/app-viajante.js?acao=equipe-link gera o link mágico de
//     convite (uso único, 30 dias). Gerar outro derruba o anterior;
//   · "Revogar" → app_acesso_revogar: tira todos os acessos, queima convites e
//     derruba as sessões abertas (a API recusa o login até uma venda nova).
// -----------------------------------------------------------------------------

export type OrigemAcessoApp = "venda_consolidada" | "manual" | "backfill";
export type BoasVindasStatus = "pendente" | "enviada" | "dispensada" | "cancelada" | "erro";

export interface AcessoAppLinha {
  id: string;
  venda_id: string | null;
  origem: OrigemAcessoApp;
  criado_em: string;
  revogado_em: string | null;
  revogado_motivo: "venda_cancelada" | "pessoa_removida" | "equipe" | null;
  boas_vindas_status: BoasVindasStatus;
  boas_vindas_em: string | null;
  viagem: string | null;
}

/** O que app_acesso_da_pessoa(cliente) devolve. */
export interface ResumoAcessoApp {
  cliente_id: string;
  tem_acesso: boolean;
  desde: string | null;
  origem: OrigemAcessoApp | null;
  revogado_pela_equipe: boolean;
  primeiro_acesso_em: string | null;
  ultimo_acesso_em: string | null;
  sessoes_abertas: number;
  link_gerado_em: string | null;
  link_pendente: boolean;
  acessos: AcessoAppLinha[];
}

export type TomAcesso = "ok" | "aviso" | "neutro" | "erro";

export const ROTULO_ORIGEM: Record<OrigemAcessoApp, string> = {
  venda_consolidada: "venda consolidada",
  manual: "liberado pela equipe",
  backfill: "venda já consolidada (carga inicial)",
};

export const ROTULO_BOAS_VINDAS: Record<BoasVindasStatus, string> = {
  pendente: "boas-vindas na fila (envio ainda desligado)",
  enviada: "boas-vindas enviada",
  dispensada: "sem boas-vindas",
  cancelada: "boas-vindas cancelada",
  erro: "boas-vindas com erro",
};

export const ROTULO_REVOGACAO: Record<NonNullable<AcessoAppLinha["revogado_motivo"]>, string> = {
  venda_cancelada: "venda cancelada",
  pessoa_removida: "saiu da venda",
  equipe: "revogado pela equipe",
};

/** dd/mm/aaaa no fuso de São Paulo ("—" sem data). */
export function dataCurta(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric" }).format(d);
}

/** Selo + linhas de texto do quadrinho (sem valores da venda, só o acesso). */
export function estadoAcessoApp(r: ResumoAcessoApp | null | undefined): { rotulo: string; tom: TomAcesso; linhas: string[] } {
  if (!r) return { rotulo: "Sem ficha", tom: "neutro", linhas: ["Esta pessoa ainda não tem ficha (cadastro único) — o acesso ao app é pela ficha."] };
  const linhas: string[] = [];
  let rotulo: string; let tom: TomAcesso;
  if (r.tem_acesso) {
    rotulo = "Tem acesso"; tom = "ok";
    linhas.push(`Desde ${dataCurta(r.desde)}${r.origem ? ` · ${ROTULO_ORIGEM[r.origem]}` : ""}`);
  } else if (r.revogado_pela_equipe) {
    rotulo = "Revogado"; tom = "erro";
    linhas.push("A equipe revogou o acesso. Uma venda nova consolidada (ou \"Copiar link\") libera de novo.");
  } else if (r.acessos.length > 0) {
    rotulo = "Sem acesso"; tom = "aviso";
    const ult = r.acessos[0];
    linhas.push(`Último acesso caiu em ${dataCurta(ult.revogado_em)}${ult.revogado_motivo ? ` (${ROTULO_REVOGACAO[ult.revogado_motivo]})` : ""}.`);
  } else {
    rotulo = "Sem acesso"; tom = "neutro";
    linhas.push("Ganha acesso sozinho quando a venda dele(a) for consolidada.");
  }
  if (r.primeiro_acesso_em) {
    linhas.push(`Já entrou no app: 1º acesso em ${dataCurta(r.primeiro_acesso_em)}, último em ${dataCurta(r.ultimo_acesso_em)}`
      + (r.sessoes_abertas > 0 ? ` · ${r.sessoes_abertas} aparelho(s) conectado(s)` : ""));
  } else if (r.tem_acesso) {
    linhas.push("Ainda não entrou no app.");
  }
  if (r.link_pendente) linhas.push(`Link de convite gerado em ${dataCurta(r.link_gerado_em)} e ainda não usado.`);
  const fila = r.acessos.find((a) => !a.revogado_em && a.boas_vindas_status === "pendente");
  if (fila) linhas.push("Boas-vindas na fila (o envio ainda está desligado).");
  return { rotulo, tom, linhas };
}

/** Pode revogar? (só faz sentido com acesso, convite pendente ou aparelho conectado) */
export function podeRevogar(r: ResumoAcessoApp | null | undefined): boolean {
  return !!r && (r.tem_acesso || r.link_pendente || r.sessoes_abertas > 0);
}

/** Erro do servidor/banco → frase pra equipe. */
export function mensagemErroAcesso(erro: unknown): string {
  const t = erro instanceof Error ? erro.message : String(erro ?? "");
  if (/sem-permissao|proibido|permission denied/i.test(t)) return "Sem permissão para o acesso ao app (só Operações, Relacionamento ou gestão).";
  if (/em-preparacao|PGRST202|could not find the function|app_viajante_acessos/i.test(t)) return "O acesso automático ao app ainda não foi ligado no banco (migration 0487).";
  // 23/12: a frase antiga ("falta o endereço do app") mandava o time caçar uma
  // configuração que não resolve — o app de celular ainda não foi construído.
  // Quem precisa dar acesso HOJE usa o Portal do Viajante, logo acima.
  if (/nao-configurado|APP_VIAJANTE_URL/i.test(t)) return "O app de celular ainda não está no ar. Para dar acesso agora, use o link do Portal do Viajante (bloco acima).";
  if (/muitas-tentativas/i.test(t)) return "Muitos links seguidos. Espere um minuto.";
  if (/nao-autenticado|sess[aã]o expirada/i.test(t)) return "Sua sessão expirou. Entre de novo no QS.";
  return t || "Não deu certo. Tente de novo.";
}
