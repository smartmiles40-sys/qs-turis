// src/lib/qs/metaConexao.ts
// -----------------------------------------------------------------------------
// O painel de conexão da Cloud API, lado do navegador (Bruno, 23/09/2026).
//
// O botão abre a janela da PRÓPRIA Meta (Cadastro Incorporado, o mesmo do
// ManyChat). Dela voltam duas coisas, por caminhos diferentes:
//   • o CÓDIGO de uso único → no retorno do FB.login;
//   • os ids do número e da conta → numa mensagem (postMessage) da janela.
// Os três vão pro servidor, que troca o código pelo token. O token nunca passa
// por aqui.
// -----------------------------------------------------------------------------

import { authHeaders } from "@/lib/qs/waInbox";

export interface NumeroMeta {
  phoneId: string;
  numero: string | null;
  nome: string | null;
  modo: "env" | "cloud" | "coexistencia";
  status: "conectado" | "desconectado" | "erro";
  origem: "painel" | "vercel" | null;
  dono: string | null;
  donoId: string | null;
  /** comercial | relacionamento (0101) | marketing (0244, automações do Tráfego). */
  setor?: "comercial" | "relacionamento" | "marketing";
  conectadoEm: string | null;
  qualidade: "GREEN" | "YELLOW" | "RED" | string | null;
  limite: string | null;
  statusMeta: string | null;
  metaErro: string | null;
  ultimaEntrada: string | null;
  /** Só número de SDR (conta própria na Coexistence): modelos da conta dele. */
  modelos?: { aprovados: number; pendentes: number; recusados: number; total: number; erro?: string } | null;
  /** Saúde na Meta (0519): o vigia lê a cada ~20 min. */
  saude?: SaudeNumero;
}

export interface SaudeNumero {
  podeEnviar: "AVAILABLE" | "LIMITED" | "BLOCKED" | string | null;
  erros: { onde?: string; codigo?: number | string | null; texto?: string | null; solucao?: string | null }[];
  marketingTravadoAte: string | null;
  tudoTravadoAte: string | null;
  motivo: string | null;
  em: string | null;
}

export interface EventoSaude {
  id: number;
  phone_number_id: string | null;
  waba_id: string | null;
  tipo: string;
  nivel: "alto" | "medio" | "info";
  titulo: string;
  detalhe: string | null;
  valido_ate: string | null;
  criado_em: string;
}

export interface PainelMeta {
  numeros: NumeroMeta[];
  cadastro: { appId: string | null; configId: string | null; podeTrocarCodigo: boolean };
  entrada: { ok: boolean | null; motivo: string | null; ultimoValidoEm?: string | null } | null;
  sdrs: { id: string; nome: string; papel?: string }[];
  /** Últimos avisos da Meta e alertas do QS sobre os números (0519). */
  eventos?: EventoSaude[];
}

async function post(body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const res = await fetch("/api/wa-config", { method: "POST", headers: await authHeaders(), body: JSON.stringify(body) });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d?.error || "O servidor recusou.");
  return d;
}

export async function carregarPainelMeta(): Promise<PainelMeta> {
  const res = await fetch("/api/wa-config?conexoes=1", { headers: await authHeaders() });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d?.error || "Não consegui carregar os números.");
  return d as PainelMeta;
}

export const atualizarSaudeMeta = () => post({ acao: "meta-saude-atualizar" });
export const salvarConfigId = (configId: string) => post({ acao: "meta-cadastro-salvar", configId });
export const desconectarNumeroMeta = (phoneId: string) => post({ acao: "meta-desconectar", phoneId });
export const copiarModelosDoOficial = (phoneId: string) => post({ acao: "meta-copiar-modelos", phoneId }) as Promise<{
  criados?: string[]; pulados?: { nome: string; motivo: string }[]; erros?: { nome: string; detalhe: string }[]; mesmaConta?: boolean;
}>;
export const registrarNumeroMeta = (phoneId: string, pin: string) => post({ acao: "meta-registrar", phoneId, pin });

/** Pede de novo o histórico do celular (Coexistência) e devolve o que a Meta respondeu. */
export interface RespostaHistorico {
  pedido: Record<string, { ok: boolean; erro?: string; codigo?: number | null }>;
  webhook: { inscrito?: boolean; campos?: string[]; temHistory?: boolean; erro?: string } | null;
}
export const pedirHistoricoMeta = (phoneId: string) => post({ acao: "meta-pedir-historico", phoneId }) as unknown as Promise<RespostaHistorico>;

// ── O SDK da Meta ────────────────────────────────────────────────────────────

interface FbLoginResposta { authResponse?: { code?: string } | null }
interface Fb {
  init(o: Record<string, unknown>): void;
  login(cb: (r: FbLoginResposta) => void, o: Record<string, unknown>): void;
}
declare global {
  interface Window { FB?: Fb; fbAsyncInit?: () => void }
}

let sdk: Promise<Fb> | null = null;

function carregarSdk(appId: string): Promise<Fb> {
  if (sdk) return sdk;
  sdk = new Promise<Fb>((resolve, reject) => {
    window.fbAsyncInit = () => {
      // v26.0 = o que o configurador da Meta gera pro app 1702747864137149
      // (28/09/2026). Com v20.0 a Meta ignorava a Coexistence.
      window.FB!.init({ appId, autoLogAppEvents: true, xfbml: false, version: "v26.0" });
      resolve(window.FB!);
    };
    const s = document.createElement("script");
    s.src = "https://connect.facebook.net/pt_BR/sdk.js";
    s.async = true;
    s.defer = true;
    s.crossOrigin = "anonymous";
    s.onerror = () => { sdk = null; reject(new Error("Não consegui carregar a janela da Meta. Confira a internet ou um bloqueador de anúncios.")); };
    document.body.appendChild(s);
  });
  return sdk;
}

export interface OpcoesConexao {
  appId: string;
  configId: string;
  /** Dono do número; null = número do TIME (o padrão, por onde falam os closers). */
  userId?: string | null;
  /** "relacionamento" = número do pós-venda (sem dono, caixa própria). */
  setor?: "comercial" | "relacionamento" | "marketing";
  /**
   * "coexistencia" (padrão, SDRs) = número continua no WhatsApp Business do celular.
   * "cloud" (closers, 03/12/2026) = número SÓ na Cloud API, sem celular: a janela
   * verifica por SMS/ligação e o servidor registra com o `pin` de 6 dígitos.
   */
  modo?: "coexistencia" | "cloud";
  pin?: string;
}

/**
 * Abre a janela da Meta, espera a pessoa terminar e manda tudo pro servidor.
 * Devolve o número conectado, ou lança com a frase certa (inclusive "cancelou").
 */
export async function conectarPelaMeta(o: OpcoesConexao): Promise<{ numero: string | null; avisos: string[] }> {
  const FB = await carregarSdk(o.appId);

  let sessao: { phone_number_id?: string; waba_id?: string } | null = null;
  let cancelou: string | null = null;
  const ouvir = (ev: MessageEvent) => {
    try {
      if (!/(^|\.)facebook\.com$/.test(new URL(ev.origin).hostname)) return;
      const d = typeof ev.data === "string" ? JSON.parse(ev.data) : ev.data;
      if (d?.type !== "WA_EMBEDDED_SIGNUP") return;
      // Diagnóstico: todo evento do cadastro vai pro console (F12). É o que diz
      // em que passo a janela parou quando a conexão não completa.
      console.info("[meta-conexao] WA_EMBEDDED_SIGNUP", d.event, d.data);
      // FINISH = cadastro comum; FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING = conclusão
      // na Coexistence (app WhatsApp Business do celular). Os dois trazem os ids.
      const evento = String(d.event || "");
      if (evento === "FINISH" || evento === "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING" || evento.startsWith("FINISH")) sessao = d.data || {};
      else if (evento === "CANCEL") cancelou = d.data?.current_step || "cancelado";
    } catch { /* outra mensagem qualquer */ }
  };
  window.addEventListener("message", ouvir);

  try {
    const code = await new Promise<string | null>((resolve) => {
      FB.login((r) => resolve(r?.authResponse?.code || null), {
        config_id: o.configId,
        response_type: "code",
        override_default_response_type: true,
        // Embedded Signup v4 (o formato antigo, com `setup` e sem `version`,
        // sai em 15/10/2026 e abria o cadastro comum). Na Coexistence o fluxo é
        // acionado ao digitar um número que já está no app WhatsApp Business:
        // a Meta mostra QR em vez de SMS.
        // Idêntico ao link que o configurador da Meta gera pro app (28/09):
        // featureType + sessionInfoVersion "3" + version "v4". O
        // sessionInfoVersion é o que faz a janela devolver waba/número por
        // postMessage.
        // Coexistence: com o featureType a Meta lê QR no app WhatsApp Business.
        // Só API (closers): SEM o featureType a Meta abre o cadastro de número
        // novo (verificação por SMS/ligação) — que quebra (HTTP 500) se o número
        // ainda estiver em algum app de WhatsApp.
        extras: o.modo === "cloud"
          ? { sessionInfoVersion: "3", version: "v4" }
          : { featureType: "whatsapp_business_app_onboarding", sessionInfoVersion: "3", version: "v4" },
      });
    });
    // A mensagem com os ids às vezes chega logo DEPOIS do retorno do login.
    for (let i = 0; i < 15 && !sessao && !cancelou; i++) await new Promise((r) => setTimeout(r, 200));

    if (!code || cancelou) throw new Error("A conexão foi cancelada na janela da Meta.");
    // Na conclusão da Coexistence (FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING) o
    // phone_number_id pode não vir — o servidor descobre pela conta com o
    // token trocado. Sem o evento nenhum, ele descobre até a conta.
    const s = sessao as { phone_number_id?: string; waba_id?: string } | null;
    const r = await post({
      acao: "meta-conectar", code, wabaId: s?.waba_id || null, phoneId: s?.phone_number_id || null,
      modo: o.modo === "cloud" ? "cloud" : "coexistencia", pin: o.modo === "cloud" ? o.pin : undefined,
      userId: o.userId || null, setor: o.setor || "comercial",
    });
    return { numero: (r.numero as string) || null, avisos: (r.avisos as string[]) || [] };
  } finally {
    window.removeEventListener("message", ouvir);
  }
}
