// src/components/sdr/settings/ConexaoMeta.tsx
// -----------------------------------------------------------------------------
// WHATSAPP (META) — o painel de conexão da Cloud API, "igual ManyChat"
// (Bruno, 23/09/2026). Conecta número clicando num botão (a janela é da própria
// Meta), mostra se cada número está saudável e se as mensagens estão chegando.
//
// Dois jeitos de conectar:
//   • SDR → Coexistência (08/10/2026): o número continua no WhatsApp Business
//     do celular e as conversas também aparecem no QS.
//   • CLOSER → só API (03/12/2026, Bruno: "para os closers não vamos usar a
//     COEX, vai ser somente a API"): número só na Cloud API, sem celular,
//     verificado por SMS/ligação na janela da Meta e registrado com PIN.
//   • Número do TIME (sem dono, padrão dos closers): escolhe-se o jeito.
// Número que ainda está em algum app de WhatsApp quebra o "só API" (HTTP 500
// na janela da Meta): tem que apagar a conta do app antes.
// -----------------------------------------------------------------------------

import { useCallback, useEffect, useState } from "react";
import {
  atualizarSaudeMeta, carregarPainelMeta, conectarPelaMeta, copiarModelosDoOficial, desconectarNumeroMeta, registrarNumeroMeta, salvarConfigId,
  type EventoSaude, type NumeroMeta, type PainelMeta,
} from "@/lib/qs/metaConexao";
import { notifyError, notifySuccess } from "@/lib/qs/notify";
import { apontarWebhookDaMeta } from "@/lib/qs/waInbox";

const AZUL = "#0147FF";

const QUALIDADE: Record<string, { txt: string; cor: string }> = {
  GREEN: { txt: "Qualidade alta", cor: "#0F7B34" },
  YELLOW: { txt: "Qualidade média", cor: "#B54708" },
  RED: { txt: "Qualidade baixa — risco de bloqueio", cor: "#B42318" },
};

const LIMITE: Record<string, string> = {
  TIER_50: "50 conversas novas/dia", TIER_250: "250 conversas novas/dia", TIER_1K: "1.000 conversas novas/dia",
  TIER_10K: "10.000 conversas novas/dia", TIER_100K: "100.000 conversas novas/dia", TIER_UNLIMITED: "sem limite",
};

const MODO: Record<NumeroMeta["modo"], string> = {
  env: "Número oficial (configurado na Vercel)",
  cloud: "Só API (sem celular)",
  coexistencia: "WhatsApp Business no celular + QS",
};

function quando(iso: string | null): string {
  if (!iso) return "nunca";
  return new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

const MOTIVO_ENTRADA: Record<string, string> = {
  "nao-chega": "A Meta não está entregando as mensagens dos clientes ao QS.",
  assinatura: "A Meta entrega, mas o QS recusa (o app secret não bate).",
  "chega-e-ignora": "As mensagens chegam, mas nenhuma está sendo gravada.",
  "sem-pulso": "O QS ainda não recebeu nenhum sinal da Meta.",
};

/** userId: "" = ainda não escolheu · TIME = número do time (sem dono). */
const TIME = "__time__";
// O número do RELACIONAMENTO saiu desta tela (13/10/2026, Bruno: "são áreas
// diferentes"): ele é conectado e cuidado em Relacionamento → WhatsApp.
interface Pedido { userId: string; modo: "coexistencia" | "cloud"; pin: string }

/** Closer = sempre só API; SDR = sempre COEX; time = o que foi escolhido. */
function modoDoDono(painel: PainelMeta, userId: string, atual: Pedido["modo"]): Pedido["modo"] {
  if (!userId || userId === TIME) return atual;
  return painel.sdrs.find((s) => s.id === userId)?.papel === "closer" ? "cloud" : "coexistencia";
}

const NIVEL_COR: Record<EventoSaude["nivel"], { fundo: string; cor: string; rotulo: string }> = {
  alto: { fundo: "#FEE4E2", cor: "#B42318", rotulo: "Alerta" },
  medio: { fundo: "#FEF0C7", cor: "#B54708", rotulo: "Atenção" },
  info: { fundo: "#F4F6FA", cor: "#334155", rotulo: "Info" },
};

const PODE_TXT: Record<string, { txt: string; cor: string }> = {
  AVAILABLE: { txt: "Meta: envio liberado", cor: "#0F7B34" },
  LIMITED: { txt: "Meta: envio LIMITADO", cor: "#B54708" },
  BLOCKED: { txt: "Meta: envio BLOQUEADO", cor: "#B42318" },
};

/** Faixa de saúde dentro do cartão do número (0519). */
function SaudeDoNumero({ n }: { n: NumeroMeta }) {
  const s = n.saude;
  if (!s) return null;
  const pode = s.podeEnviar ? PODE_TXT[s.podeEnviar] : null;
  return (
    <div className="flex flex-col gap-1">
      {pode && <div className="text-[12px] font-medium" style={{ color: pode.cor }}>● {pode.txt}</div>}
      {s.tudoTravadoAte && (
        <div className="p-2 rounded-lg text-[12px]" style={{ background: "#FEE4E2", color: "#B42318" }}>
          <strong>Restringido pela Meta até {quando(s.tudoTravadoAte)}:</strong> nenhum modelo sai por este número
          (o QS barra). Responder quem escreveu nas últimas 24h continua.{s.motivo ? ` (${s.motivo})` : ""}
        </div>
      )}
      {!s.tudoTravadoAte && s.marketingTravadoAte && (
        <div className="p-2 rounded-lg text-[12px]" style={{ background: "#FEF0C7", color: "#B54708" }}>
          <strong>Sem MARKETING até {quando(s.marketingTravadoAte)}:</strong> o QS barra modelo de marketing por este
          número. Utilidade e conversa dentro das 24h seguem.{s.motivo ? ` (${s.motivo})` : ""}
        </div>
      )}
      {s.podeEnviar && s.podeEnviar !== "AVAILABLE" && s.erros.length > 0 && (
        <ul className="text-[12px] text-gray-700 list-disc pl-4">
          {s.erros.slice(0, 4).map((e, i) => (
            <li key={i}>{e.texto || "Sem descrição"}{e.codigo ? ` [${e.codigo}]` : ""}{e.solucao ? <span className="text-gray-500"> — {e.solucao}</span> : null}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Quadro geral: situação de cada número + últimos avisos da Meta (0519). */
function QuadroSaude({ painel, ocupado, onAtualizar }: { painel: PainelMeta; ocupado: boolean; onAtualizar: () => void }) {
  const [aberto, setAberto] = useState<number | null>(null);
  const nomes = new Map(painel.numeros.map((n) => [n.phoneId, n.dono || n.nome || n.numero || n.phoneId]));
  const eventos = (painel.eventos || []).slice(0, 15);
  const leituras = painel.numeros.map((n) => n.saude?.em).filter(Boolean) as string[];
  const ultima = leituras.sort().pop() || null;
  return (
    <section className="rounded-xl border border-gray-200 p-4 flex flex-col gap-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-gray-900">Saúde dos números na Meta</h3>
          <p className="text-[12px] text-gray-500">
            O QS lê qualidade, limite e restrições a cada ~20 min e recebe os avisos da Meta na hora. Alerta e atenção
            viram cartão no #ti e avisam o dono do número. Última leitura: {quando(ultima)}.
          </p>
        </div>
        <button disabled={ocupado} onClick={onAtualizar}
          className="qs-tam-sm shrink-0 rounded-md px-2 py-1 text-[12px] font-medium border border-gray-300 bg-white hover:bg-gray-50 disabled:opacity-40">
          Ler agora na Meta
        </button>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-[12px]">
          <thead>
            <tr className="text-left text-gray-500">
              <th className="py-1 pr-2 font-medium">Número</th>
              <th className="py-1 pr-2 font-medium">Qualidade</th>
              <th className="py-1 pr-2 font-medium">Limite/dia</th>
              <th className="py-1 pr-2 font-medium">Envio</th>
              <th className="py-1 font-medium">Trava</th>
            </tr>
          </thead>
          <tbody>
            {painel.numeros.filter((n) => n.status === "conectado").map((n) => {
              const q = n.qualidade ? QUALIDADE[n.qualidade] : null;
              const pode = n.saude?.podeEnviar ? PODE_TXT[n.saude.podeEnviar] : null;
              const trava = n.saude?.tudoTravadoAte ? `tudo até ${quando(n.saude.tudoTravadoAte)}`
                : n.saude?.marketingTravadoAte ? `marketing até ${quando(n.saude.marketingTravadoAte)}` : "—";
              return (
                <tr key={n.phoneId} className="border-t border-gray-100">
                  <td className="py-1 pr-2">{n.dono || n.nome || "—"} <span className="text-gray-400">{n.numero || ""}</span>
                    {n.setor && n.setor !== "comercial" ? <span className="text-gray-400"> · {n.setor}</span> : null}</td>
                  <td className="py-1 pr-2" style={{ color: q?.cor }}>{q ? q.txt.split(" —")[0] : "—"}</td>
                  <td className="py-1 pr-2">{n.limite ? (LIMITE[n.limite] || n.limite).replace(" conversas novas/dia", "") : "—"}</td>
                  <td className="py-1 pr-2" style={{ color: pode?.cor }}>{pode ? pode.txt.replace("Meta: envio ", "") : "—"}</td>
                  <td className="py-1" style={{ color: trava === "—" ? undefined : "#B42318" }}>{trava}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div>
        <div className="text-[12px] font-semibold text-gray-700 mb-1">Últimos avisos</div>
        {eventos.length === 0 && <div className="text-[12px] text-gray-500">Nenhum aviso da Meta ainda.</div>}
        <ul className="flex flex-col gap-1">
          {eventos.map((e) => {
            const c = NIVEL_COR[e.nivel] || NIVEL_COR.info;
            return (
              <li key={e.id} className="rounded-lg px-2 py-1 text-[12px]" style={{ background: c.fundo, color: c.cor }}>
                <button className="w-full text-left" onClick={() => setAberto(aberto === e.id ? null : e.id)}>
                  <strong>{c.rotulo}</strong> · {quando(e.criado_em)} · {e.titulo}
                  {e.phone_number_id && nomes.get(e.phone_number_id) && !e.titulo.includes(String(nomes.get(e.phone_number_id))) ? ` (${nomes.get(e.phone_number_id)})` : ""}
                </button>
                {aberto === e.id && e.detalhe && <div className="mt-1 whitespace-pre-line text-gray-700">{e.detalhe}</div>}
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}

export default function ConexaoMeta() {
  const [painel, setPainel] = useState<PainelMeta | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [configId, setConfigId] = useState("");
  const [pedido, setPedido] = useState<Pedido | null>(null);

  const carregar = useCallback(async () => {
    try {
      const p = await carregarPainelMeta();
      setPainel(p);
      setConfigId(p.cadastro.configId || "");
      setErro(null);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não consegui carregar.");
    }
  }, []);

  useEffect(() => { void carregar(); }, [carregar]);

  async function lerSaude() {
    setOcupado(true);
    try {
      await atualizarSaudeMeta();
      await carregar();
      notifySuccess("Saúde dos números lida na Meta.");
    } catch (e) {
      notifyError(e instanceof Error ? e.message : "Não consegui ler na Meta.");
    } finally {
      setOcupado(false);
    }
  }

  async function guardarConfig() {
    setOcupado(true);
    try {
      await salvarConfigId(configId);
      notifySuccess("Configuração salva. O botão de conectar já pode ser usado.");
      await carregar();
    } catch (e) {
      notifyError(e instanceof Error ? e.message : "Não consegui salvar.");
    } finally {
      setOcupado(false);
    }
  }

  async function conectar(p: Pedido) {
    if (!painel?.cadastro.appId || !painel.cadastro.configId) return;
    if (!p.userId) { notifyError("Escolha de quem é o número."); return; }
    if (p.modo === "cloud" && !/^\d{6}$/.test(p.pin)) { notifyError("Crie um PIN de 6 números (anote: é a verificação em duas etapas do número)."); return; }
    setOcupado(true);
    try {
      const r = await conectarPelaMeta({
        appId: painel.cadastro.appId, configId: painel.cadastro.configId,
        userId: p.userId === TIME ? null : p.userId,
        setor: "comercial",
        modo: p.modo, pin: p.pin,
      });
      notifySuccess(`Conectado: ${r.numero || "número"}.`);
      if (r.avisos.length) notifyError(`Conectado, com avisos: ${r.avisos.join(" · ")}`);
      setPedido(null);
      await carregar();
    } catch (e) {
      notifyError(e instanceof Error ? e.message : "Não consegui conectar.");
    } finally {
      setOcupado(false);
    }
  }

  async function apontar() {
    setOcupado(true);
    const r = await apontarWebhookDaMeta();
    setOcupado(false);
    if (r.ok) { notifySuccess(`Webhook apontado para ${r.callbackUrl}. Mande um "oi" pro número pra testar.`); await carregar(); }
    else notifyError(r.error || "A Meta recusou.");
  }

  async function copiarModelos(n: NumeroMeta) {
    setOcupado(true);
    try {
      const r = await copiarModelosDoOficial(n.phoneId);
      if (r.mesmaConta) { notifySuccess("Este número usa a mesma conta do oficial — os modelos já são os mesmos."); return; }
      const midia = (r.pulados || []).filter((p) => p.motivo !== "já existe");
      notifySuccess(`${r.criados?.length || 0} modelo(s) enviados pra aprovação da Meta nesta conta.`);
      if (midia.length) notifyError(`Com mídia no topo, criar à mão nesta conta: ${midia.map((p) => p.nome).join(", ")}.`);
      if (r.erros?.length) notifyError(`A Meta recusou: ${r.erros.map((e) => `${e.nome} (${e.detalhe})`).join(" · ")}`);
      await carregar();
    } catch (e) {
      notifyError(e instanceof Error ? e.message : "Não consegui copiar os modelos.");
    } finally {
      setOcupado(false);
    }
  }

  async function registrar(n: NumeroMeta) {
    const pin = window.prompt("Crie um PIN de 6 números para este número (anote — é a verificação em duas etapas dele):") || "";
    if (!pin) return;
    if (!/^\d{6}$/.test(pin)) { notifyError("O PIN tem 6 números."); return; }
    setOcupado(true);
    try {
      await registrarNumeroMeta(n.phoneId, pin);
      notifySuccess("Número registrado na Cloud API.");
      await carregar();
    } catch (e) {
      notifyError(e instanceof Error ? e.message : "Não consegui registrar.");
    } finally {
      setOcupado(false);
    }
  }

  async function desconectar(n: NumeroMeta) {
    if (!window.confirm(`${n.origem === "vercel" ? "Desativar" : "Desconectar"} ${n.numero || n.phoneId} no QS? O QS para de enviar e receber por este número.`)) return;
    setOcupado(true);
    try {
      await desconectarNumeroMeta(n.phoneId);
      notifySuccess("Número desconectado do QS.");
      await carregar();
    } catch (e) {
      notifyError(e instanceof Error ? e.message : "Não consegui desconectar.");
    } finally {
      setOcupado(false);
    }
  }

  if (erro) {
    return (
      <div className="space-y-3">
        <div className="p-4 rounded-lg text-sm" style={{ background: "#FEE4E2", color: "#B42318" }}>{erro}</div>
        <button onClick={() => void carregar()} className="qs-tam px-3 py-2 text-sm rounded-lg border border-gray-200">Tentar de novo</button>
      </div>
    );
  }
  if (!painel) return <div className="text-sm text-gray-500">Carregando…</div>;

  const pronto = Boolean(painel.cadastro.appId && painel.cadastro.configId && painel.cadastro.podeTrocarCodigo);
  const entrada = painel.entrada;

  return (
    <div className="space-y-6">
      <header>
        <h2 className="text-base font-bold text-gray-900">WhatsApp (Meta)</h2>
        <p className="text-sm text-gray-500 mt-1">
          Conecte o WhatsApp ao QS pela janela oficial da Meta — sem copiar token. Todo o envio e
          recebimento de mensagens do QS passa por aqui.
        </p>
      </header>

      {/* ── As mensagens estão chegando? ─────────────────────────────────── */}
      {entrada && (
        <div className="p-3 rounded-lg text-sm"
          style={entrada.ok ? { background: "#DCFCE7", color: "#0F7B34" } : { background: "#FEF0C7", color: "#B54708" }}>
          {entrada.ok
            ? <>Mensagens dos clientes chegando normalmente (último sinal: {quando(entrada.ultimoValidoEm ?? null)}).</>
            : <><strong>{MOTIVO_ENTRADA[entrada.motivo || ""] || "Entrada de mensagens com problema."}</strong>{" "}
                <button disabled={ocupado} onClick={() => void apontar()}
                  className="ml-1 rounded-md px-2 py-1 font-medium text-white disabled:opacity-50" style={{ background: "#B54708" }}>
                  Apontar o webhook da Meta para o QS
                </button></>}
        </div>
      )}

      <QuadroSaude painel={painel} ocupado={ocupado} onAtualizar={() => void lerSaude()} />

      {/* ── Números ──────────────────────────────────────────────────────── */}
      <section className="grid gap-3 sm:grid-cols-2">
        {painel.numeros.filter((n) => n.setor !== "relacionamento" && n.setor !== "marketing").map((n) => {
          const q = n.qualidade ? QUALIDADE[n.qualidade] : null;
          const ligado = n.status === "conectado";
          return (
            <div key={n.phoneId} className="rounded-xl border border-gray-200 p-4 flex flex-col gap-2">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-semibold text-gray-900">{n.numero || n.phoneId}</div>
                  <div className="text-[12px] text-gray-500 truncate">{n.nome || "—"}</div>
                </div>
                <span className="px-2 py-0.5 rounded-full text-[11px] font-bold whitespace-nowrap"
                  style={ligado ? { color: "#0F7B34", background: "#DCFCE7" } : { color: "#B42318", background: "#FEE4E2" }}>
                  {ligado ? "conectado" : "desconectado"}
                </span>
              </div>
              <div className="text-[12px] text-gray-600">
                {MODO[n.modo]}{n.setor === "relacionamento" ? " · Relacionamento (pós-venda)" : n.dono ? ` · de ${n.dono}` : n.modo !== "env" ? " · número do time (closers)" : ""}
              </div>
              {q && <div className="text-[12px] font-medium" style={{ color: q.cor }}>● {q.txt}</div>}
              {n.limite && <div className="text-[12px] text-gray-600">Limite: {LIMITE[n.limite] || n.limite}</div>}
              <SaudeDoNumero n={n} />
              {n.metaErro && <div className="text-[12px]" style={{ color: "#B42318" }}>A Meta respondeu: {n.metaErro}</div>}
              {ligado && n.statusMeta && n.statusMeta !== "CONNECTED" && (
                <div className="p-2 rounded-lg text-[12px]" style={{ background: "#FEF0C7", color: "#B54708" }}>
                  Na Meta este número está <strong>{n.statusMeta}</strong> — ainda não envia nem recebe.
                  <button disabled={ocupado} onClick={() => void registrar(n)}
                    className="ml-2 rounded-md px-2 py-1 font-medium text-white" style={{ background: "#B54708" }}>
                    Registrar com PIN
                  </button>
                </div>
              )}
              {n.donoId && ligado && (
                <div className="p-2 rounded-lg text-[12px] flex items-center justify-between gap-2" style={{ background: "#F4F6FA", color: "#334155" }}>
                  <span>
                    {n.modelos?.erro ? "Modelos: não consegui ler a conta."
                      : n.modelos ? <>Modelos nesta conta: <b>{n.modelos.aprovados}</b> aprovados · <b>{n.modelos.pendentes}</b> em análise{n.modelos.recusados ? <> · <b>{n.modelos.recusados}</b> recusados</> : null}</>
                      : "Modelos: —"}
                  </span>
                  <button disabled={ocupado} onClick={() => void copiarModelos(n)}
                    className="qs-tam-sm shrink-0 rounded-md px-2 py-1 font-medium border border-gray-300 bg-white hover:bg-gray-50 disabled:opacity-40">
                    Copiar modelos do oficial
                  </button>
                </div>
              )}
              <div className="text-[11px] text-gray-400">Última mensagem de cliente: {quando(n.ultimaEntrada)}</div>
              <div className="flex gap-2 pt-1">
                <button disabled={!pronto || ocupado}
                  onClick={() => setPedido({ userId: n.donoId || TIME, modo: n.modo === "cloud" ? "cloud" : "coexistencia", pin: "" })}
                  className="flex-1 px-3 py-2 text-sm rounded-lg font-medium text-white disabled:opacity-40"
                  style={{ background: AZUL }}>
                  {ligado ? "Reconectar" : "Conectar"}
                </button>
                {ligado && (
                  <button disabled={ocupado} onClick={() => void desconectar(n)}
                    className="qs-tam px-3 py-2 text-sm rounded-lg border border-gray-200 text-gray-700 hover:bg-gray-50">
                    {n.origem === "vercel" ? "Desativar" : "Desconectar"}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </section>

      {!pronto && (
        <div className="p-3 rounded-lg text-sm" style={{ background: "#EEF2FF", color: "#1E3A8A" }}>
          <strong>Os botões de conectar estão travados</strong> porque falta{" "}
          {!painel.cadastro.appId ? "o META_CALLS_APP_ID na Vercel"
            : !painel.cadastro.podeTrocarCodigo ? "o META_CALLS_APP_SECRET na Vercel"
            : "colar o ID da configuração da Meta no quadro \"Configuração do botão\", aqui embaixo"}.
          {" "}É um passo feito uma vez só.
        </div>
      )}

      {painel.numeros.some((n) => n.setor === "relacionamento") && (
        <p className="text-[12px] text-gray-500">
          O número do Relacionamento (pós-venda) é cuidado na área de Relacionamento → WhatsApp (conexão).
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        <button disabled={!pronto || ocupado} onClick={() => setPedido({ userId: "", modo: "coexistencia", pin: "" })}
          className="px-4 py-2 text-sm rounded-lg font-medium text-white disabled:opacity-40" style={{ background: AZUL }}>
          + Conectar WhatsApp Business
        </button>
        <button disabled={!pronto || ocupado} onClick={() => setPedido({ userId: "", modo: "cloud", pin: "" })}
          className="px-4 py-2 text-sm rounded-lg font-medium border disabled:opacity-40" style={{ borderColor: AZUL, color: AZUL }}>
          + Conectar número de closer (só API)
        </button>
      </div>

      {/* ── Configuração do botão (uma vez só) ───────────────────────────── */}
      <section className="rounded-xl border border-gray-200 p-4 space-y-2">
        <h3 className="text-sm font-bold text-gray-900">Configuração do botão (feita uma vez)</h3>
        {!painel.cadastro.appId && (
          <p className="text-[12px]" style={{ color: "#B42318" }}>Falta META_CALLS_APP_ID na Vercel.</p>
        )}
        {!painel.cadastro.podeTrocarCodigo && (
          <p className="text-[12px]" style={{ color: "#B42318" }}>Falta META_CALLS_APP_SECRET na Vercel.</p>
        )}
        <p className="text-[12px] text-gray-500">
          Na Meta: <strong>developers.facebook.com</strong> → o app → <strong>Login do Facebook para Empresas</strong> →
          <strong> Configurações</strong> → criar uma configuração do tipo <em>Cadastro incorporado do WhatsApp</em>.
          Copie o número dela (o "ID da configuração") e cole aqui. No mesmo app, cadastre o domínio
          <span className="font-mono"> qs-turis.vercel.app</span> em "Domínios permitidos para o SDK do JavaScript".
        </p>
        <div className="flex gap-2">
          <input value={configId} onChange={(e) => setConfigId(e.target.value.replace(/\D/g, ""))}
            placeholder="ID da configuração" inputMode="numeric"
            className="flex-1 px-3 py-2 text-sm rounded-lg border border-gray-200 font-mono" />
          <button disabled={ocupado || configId === (painel.cadastro.configId || "")} onClick={() => void guardarConfig()}
            className="px-3 py-2 text-sm rounded-lg font-medium text-white disabled:opacity-40" style={{ background: AZUL }}>
            Salvar
          </button>
        </div>
        {painel.cadastro.appId && <p className="text-[11px] text-gray-400">App: {painel.cadastro.appId}</p>}
      </section>

      {/* ── Antes de abrir a janela da Meta ──────────────────────────────── */}
      {pedido && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40" onClick={() => !ocupado && setPedido(null)}>
          <div className="bg-white rounded-xl max-w-md w-full p-5 space-y-3" onClick={(e) => e.stopPropagation()}>
            <h4 className="text-base font-bold text-gray-900">
              {pedido.modo === "cloud" ? "Conectar número só pela API (closer)" : "Conectar um WhatsApp Business"}
            </h4>
            <select value={pedido.userId}
              onChange={(e) => setPedido({ ...pedido, userId: e.target.value, modo: modoDoDono(painel, e.target.value, pedido.modo) })}
              className="w-full px-3 py-2 text-sm rounded-lg border border-gray-200">
              <option value="">De quem é o número?</option>
              <option value={TIME}>Número do time — closers (padrão)</option>
              {painel.sdrs.filter((s) => s.papel === "closer").length > 0 && (
                <optgroup label="Closers — só API">
                  {painel.sdrs.filter((s) => s.papel === "closer").map((s) => <option key={s.id} value={s.id}>{s.nome}</option>)}
                </optgroup>
              )}
              <optgroup label="SDRs — WhatsApp Business no celular">
                {painel.sdrs.filter((s) => s.papel !== "closer").map((s) => <option key={s.id} value={s.id}>{s.nome}</option>)}
              </optgroup>
            </select>
            {pedido.userId === TIME && (
              <div className="flex gap-2 text-[12px]">
                {(["cloud", "coexistencia"] as const).map((m) => (
                  <button key={m} type="button" onClick={() => setPedido({ ...pedido, modo: m })}
                    className="flex-1 px-2 py-1.5 rounded-lg border"
                    style={pedido.modo === m ? { borderColor: AZUL, color: AZUL, background: "#EEF2FF", fontWeight: 600 } : { borderColor: "#E5E7EB", color: "#374151" }}>
                    {m === "cloud" ? "Só API (sem celular)" : "Celular + QS (COEX)"}
                  </button>
                ))}
              </div>
            )}
            {pedido.modo === "cloud" ? (
              <>
                <div className="text-sm text-gray-600 space-y-1.5">
                  <p>O número fica <strong>só na API</strong>: o closer conversa pelo QS, sem WhatsApp no celular.</p>
                  <p className="p-2 rounded-lg text-[12px]" style={{ background: "#FEF0C7", color: "#B54708" }}>
                    O número <strong>não pode estar em nenhum app de WhatsApp</strong> (nem Business). Se estiver,
                    apague a conta no app antes (Configurações → Conta → Apagar conta) — senão a janela da Meta trava.
                    Use um chip/número que receba SMS ou ligação: a Meta manda um código para confirmar.
                  </p>
                  <p>Na janela da Meta: escolha a empresa, crie ou escolha a conta do WhatsApp, digite o número,
                    o nome de exibição e confirme o código.</p>
                </div>
                <input value={pedido.pin} onChange={(e) => setPedido({ ...pedido, pin: e.target.value.replace(/\D/g, "").slice(0, 6) })}
                  placeholder="PIN de 6 números (anote)" inputMode="numeric"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-gray-200 font-mono tracking-widest" />
                <p className="text-[11px] text-gray-500 -mt-1">
                  É a verificação em duas etapas do número. Guarde: a Meta pede de novo se o número for reconectado.
                </p>
              </>
            ) : (
              <p className="text-sm text-gray-600">
                O número precisa estar no app <strong>WhatsApp Business</strong> (não no WhatsApp comum). Na
                janela da Meta, digite o número: ela mostra um QR para ler NO APP WhatsApp Business do celular
                dele. O número continua no celular e as conversas passam a aparecer também no QS.
              </p>
            )}
            {pedido.userId === TIME && (
              <p className="text-[12px] text-gray-500">
                Vira o número padrão do QS: os closers falam por ele, e também quem ainda não tem número próprio.
              </p>
            )}
            <div className="flex gap-2 justify-end pt-2">
              <button disabled={ocupado} onClick={() => setPedido(null)}
                className="qs-tam px-3 py-2 text-sm rounded-lg border border-gray-200 text-gray-700">Cancelar</button>
              <button disabled={ocupado} onClick={() => void conectar(pedido)}
                className="px-3 py-2 text-sm rounded-lg font-medium text-white disabled:opacity-60" style={{ background: AZUL }}>
                {ocupado ? "Conectando…" : "Abrir a janela da Meta"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
