// src/clientes/ContextoDoComercial.tsx
// -----------------------------------------------------------------------------
// "O QUE O COMERCIAL SABE" — somente leitura. Nasceu na visão cruzada (13/11:
// origem/UTM, motivo de perda, formulário, notas do SDR e reuniões) e, em
// 03/12/2026 (Bruno: "o processo é um só — a mesma informação que o SDR vai ter
// vai ser a que chega pro Relacionamento/Operações"), passou a mostrar TUDO o
// que o Comercial anotou, sem ninguém redigitar:
//   • do SDR: ficha SPIN/BANT, temperatura, interesse, cidade, Instagram e a
//     conversa do WhatsApp/Direct (carregada ao clicar);
//   • do closer: Informações da venda (destino, quem vai, datas, obs), valor e
//     tipo previstos, contrato, pagamento, preferências, notas do cartão,
//     propostas e a venda (itens + quem vai).
//
// Onde aparece: ficha do cliente do Rel (aba "Comercial"), gaveta da pessoa e
// passageiro no Ops (BlocoFichaCliente), ficha da viagem do Rel (viagemId: o
// lead DAQUELA venda primeiro) e Vendas para revisar do Ops (recolhido).
//
// Reaproveita o que já existe — nada duplicado:
//   • <ReunioesDoCliente somenteLeitura> — lê qs_meetings direto (a RLS deixa
//     qualquer usuário ativo ler reuniões e transcrições).
//   • <RespostasDoFormulario respostasProntas> — as respostas vêm pela RPC.
// Dados: pessoa_contexto_comercial / viagem_contexto_comercial / comercial_conversa
// (0460, security definer: Rel, Ops, Fin e gestão). Sem acesso ou sem migration
// o bloco simplesmente não aparece.
// -----------------------------------------------------------------------------
import { useEffect, useState, type ReactNode } from "react";
import ReunioesDoCliente from "@/controle-comercial/ReunioesDoCliente";
import RespostasDoFormulario from "@/components/sdr/leads/RespostasDoFormulario";
import { TIPOS_DE_VENDA } from "@/components/sdr/agenda/DesfechoVenda";
import { conversaDoComercial, jornadaDaPessoa, jornadaDaViagem, resumoDaPessoa } from "./visaoCruzada";
import { ETAPA_NEGOCIO, brl, dataCurta, textoOrigem, type LeadComercial, type ResumoSetores } from "./visaoCruzadaRegras";
import {
  ROTULO_ESTADO_VENDA, linhasDoCloser, linhasPreferencias, linhasSpin, temperaturaDoLead, textoConversa, textoDatas,
  type JornadaComercial, type LeadJornada, type MensagemComercial,
} from "./jornadaRegras";

const SEM_RESPOSTAS: LeadComercial["respostas"] = [];
const tx = { forte: "var(--text)", medio: "var(--muted)", fraco: "var(--subtle)" };
const dataHora = (iso: string) => new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" });
const primeiro = (s?: string | null) => (s ?? "").trim().split(/\s+/)[0] || "";
const nomeTipo = (id: string) => TIPOS_DE_VENDA.find((t) => t.id === id)?.nome ?? null;
const COR_TEMP: Record<string, string> = { quente: "var(--danger, #DC2626)", morna: "var(--warn-ink, #B45309)", fria: "var(--info, #2563EB)" };

export interface ContextoDoComercialProps {
  /** A ficha da pessoa (rel_clientes). */
  clienteId?: string | null;
  /** Ficha da viagem: o lead da venda desta viagem vem primeiro (cai na da pessoa sem a 0460). */
  viagemId?: string | null;
  titulo?: string;
  /** Começa fechado (uma linha) — pra telas cheias como Vendas para revisar. */
  recolhido?: boolean;
  /** O que mostrar quando a pessoa não passou pelo Comercial (padrão: nada). */
  seVazio?: ReactNode;
}

export default function ContextoDoComercial({ clienteId, viagemId, titulo = "O que o Comercial sabe", recolhido = false, seVazio }: ContextoDoComercialProps) {
  const [d, setD] = useState<{ ctx: JornadaComercial | null; resumo: ResumoSetores | null } | null>(null);

  useEffect(() => {
    let vivo = true;
    setD(null);
    void (async () => {
      let ctx: JornadaComercial | null = viagemId ? await jornadaDaViagem(viagemId) : null;
      if (!ctx && clienteId) ctx = await jornadaDaPessoa(clienteId);
      const resumo = clienteId ? await resumoDaPessoa(clienteId) : null;
      if (vivo) setD({ ctx, resumo });
    })();
    return () => { vivo = false; };
  }, [clienteId, viagemId]);

  const leads = d?.ctx?.leads ?? [];
  if (!d) return seVazio ? <p style={{ margin: 0, fontSize: 13, color: tx.fraco }}>Carregando o que o Comercial sabe…</p> : null;
  if (!leads.length) return seVazio ?? null;

  const proprios = leads.filter((l) => l.via !== "acompanhante");
  const base = proprios[proprios.length - 1] ?? leads[leads.length - 1];
  const origem = textoOrigem(d.resumo?.origem ?? (proprios.length ? base : null));
  const chegou = d.resumo?.origem?.chegou_em ?? (proprios.length ? base?.chegou_em : null) ?? null;
  const motivo = d.resumo?.motivo_perda ?? null;

  const corpo = (
    <>
      {(origem || motivo || chegou) && (
        <div style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
          {(origem || chegou) && (
            <span><span style={{ color: tx.medio }}>Chegou por: </span>
              <b style={{ color: tx.forte }}>{origem || "origem não informada"}</b>
              {chegou && <span style={{ color: tx.medio }}> · {dataCurta(chegou)}</span>}
            </span>
          )}
          {motivo && <span><span style={{ color: tx.medio }}>Motivo de perda: </span><b style={{ color: tx.forte }}>{motivo}</b></span>}
        </div>
      )}
      {leads.map((l, i) => <LeadDoComercial key={`${l.id}-${l.via ?? ""}`} l={l} aberto={i === 0} mostrarOrigem={leads.length > 1} />)}
    </>
  );

  const caixa = { border: "1px solid var(--border)", borderRadius: 12, padding: 14, display: "flex", flexDirection: "column" as const, gap: 12 };
  const legenda = <span style={{ fontSize: 12, color: tx.fraco }}>somente leitura · do SDR e do closer, sem redigitar</span>;

  if (recolhido) {
    return (
      <details aria-label={titulo} style={caixa}>
        <summary style={{ cursor: "pointer", display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: 8 }}>
          <b style={{ fontSize: 13.5, color: tx.forte }}>{titulo}</b>
          <span style={{ fontSize: 12, color: tx.medio }}>{resumoDoLead(leads[0])}</span>
        </summary>
        <div style={{ display: "flex", flexDirection: "column", gap: 12, marginTop: 10 }}>{legenda}{corpo}</div>
      </details>
    );
  }
  return (
    <section aria-label={titulo} style={caixa}>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: 8 }}>
        <h3 style={{ margin: 0, fontSize: 14, fontWeight: 700, color: tx.forte, flex: 1 }}>{titulo}</h3>
        {legenda}
      </div>
      {corpo}
    </section>
  );
}

/** Uma linha que resume o lead (summary). */
function resumoDoLead(l: LeadJornada): string {
  return [
    l.via === "acompanhante" ? `foi junto na compra de ${l.comprador || "outra pessoa"}` : null,
    l.chegou_em ? `chegou ${dataCurta(l.chegou_em)}` : null,
    l.dono ? `SDR ${primeiro(l.dono)}` : null,
    l.negocio ? `${ETAPA_NEGOCIO[l.negocio.etapa] ?? l.negocio.etapa}${l.negocio.closer ? ` com ${primeiro(l.negocio.closer)}` : ""}` : null,
  ].filter(Boolean).join(" · ");
}

function Grade({ linhas }: { linhas: { rotulo: string; valor: ReactNode }[] }) {
  if (!linhas.length) return null;
  return (
    <dl style={{ margin: 0, display: "grid", gridTemplateColumns: "minmax(110px, max-content) 1fr", columnGap: 10, rowGap: 4, fontSize: 12.5 }}>
      {linhas.map((x, k) => (
        <div key={k} style={{ display: "contents" }}>
          <dt style={{ color: tx.medio }}>{x.rotulo}</dt>
          <dd style={{ margin: 0, color: tx.forte, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{x.valor}</dd>
        </div>
      ))}
    </dl>
  );
}

function Titulo({ children }: { children: ReactNode }) {
  return <span style={{ fontSize: 12, fontWeight: 700, color: tx.fraco, textTransform: "uppercase", letterSpacing: ".04em" }}>{children}</span>;
}

function Notas({ notas, rotulo }: { notas: LeadComercial["notas"] | undefined; rotulo: string }) {
  if (!notas?.length) return null;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <span style={{ fontSize: 12, fontWeight: 600, color: tx.fraco }}>{rotulo}</span>
      {notas.map((n) => (
        <div key={n.id} style={{ fontSize: 12.5, color: tx.medio }}>
          <span style={{ color: tx.fraco }}>{dataHora(n.criado_em)}{n.autor ? ` · ${primeiro(n.autor)}` : ""}: </span>
          <span style={{ whiteSpace: "pre-wrap", color: tx.forte }}>{n.texto}</span>
        </div>
      ))}
    </div>
  );
}

function LeadDoComercial({ l, aberto, mostrarOrigem }: { l: LeadJornada; aberto: boolean; mostrarOrigem: boolean }) {
  const [verConversa, setVerConversa] = useState(false);
  const temp = temperaturaDoLead(l);
  const spin = linhasSpin(l.spin);
  const conversa = textoConversa(l.conversa);
  const ng = l.negocio;
  const doCloser = linhasDoCloser(ng, nomeTipo);
  const prefs = linhasPreferencias(ng?.preferencias);
  const venda = ng?.venda ?? null;
  const sdr = ([
    temp ? { rotulo: "Temperatura", valor: <b style={{ color: COR_TEMP[temp] ?? tx.forte }}>{temp}</b> } : null,
    l.interesse ? { rotulo: "Interesse", valor: l.interesse } : null,
    l.cidade ? { rotulo: "Cidade", valor: l.cidade } : null,
    l.instagram ? { rotulo: "Instagram", valor: l.instagram.startsWith("@") ? l.instagram : `@${l.instagram}` } : null,
    ...spin.filter((s) => s.rotulo !== "Temperatura" || !temp),
  ] as ({ rotulo: string; valor: ReactNode } | null)[]).filter((x): x is { rotulo: string; valor: ReactNode } => !!x);
  const temConversa = (l.conversa?.wa ?? 0) + (l.conversa?.ig ?? 0) > 0;

  return (
    <details open={aberto} style={{ borderTop: "1px solid var(--border)", paddingTop: 10 }}>
      <summary style={{ cursor: "pointer", fontSize: 13, color: tx.forte, display: "flex", flexWrap: "wrap", gap: 6 }}>
        <b>{l.nome || "Lead"}</b>
        {l.via === "esta_viagem" && <span style={{ fontSize: 11.5, fontWeight: 600, color: "var(--rel-ink, #0E7490)" }}>venda desta viagem</span>}
        <span style={{ color: tx.medio }}>{resumoDoLead(l)}</span>
      </summary>

      <div style={{ display: "flex", flexDirection: "column", gap: 12, marginTop: 10 }}>
        {(ng?.motivo_perda || l.motivo_perda) && (
          <p style={{ margin: 0, fontSize: 12.5, color: tx.medio }}>
            Perda: <b style={{ color: tx.forte }}>{ng?.motivo_perda || l.motivo_perda}</b>
          </p>
        )}
        {mostrarOrigem && textoOrigem(l) && <p style={{ margin: 0, fontSize: 12.5, color: tx.medio }}>Origem: {textoOrigem(l)}</p>}

        {/* ── SDR ── */}
        {(sdr.length > 0 || conversa) && (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <Titulo>O que o SDR descobriu{l.dono ? ` · ${primeiro(l.dono)}` : ""}</Titulo>
            <Grade linhas={sdr} />
            {conversa && (
              <p style={{ margin: 0, fontSize: 12.5, color: tx.medio }}>
                {conversa}
                {temConversa && (
                  <> · <button type="button" onClick={() => setVerConversa((v) => !v)}
                    style={{ background: "none", border: 0, padding: 0, cursor: "pointer", color: "var(--rel-ink, #0E7490)", fontWeight: 600, textDecoration: "underline", fontSize: 12.5 }}>
                    {verConversa ? "esconder conversa" : "ver conversa"}
                  </button></>
                )}
              </p>
            )}
            {verConversa && <ConversaDoComercial leadId={l.id} />}
          </div>
        )}

        <RespostasDoFormulario leadId={l.id} variante="ficha" respostasProntas={l.respostas ?? SEM_RESPOSTAS} />
        <Notas notas={l.notas} rotulo="Notas do SDR" />

        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <span style={{ fontSize: 12, fontWeight: 600, color: tx.fraco }}>Reuniões</span>
          <ReunioesDoCliente leadId={l.id} somenteLeitura />
        </div>

        {/* ── Closer ── */}
        {ng && (doCloser.length > 0 || prefs.length > 0 || (ng.notas?.length ?? 0) > 0 || venda) && (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <Titulo>O que o closer acrescentou{ng.closer ? ` · ${primeiro(ng.closer)}` : ""}</Titulo>
            <Grade linhas={doCloser} />
            {prefs.length > 0 && <Grade linhas={prefs.map((p) => ({ rotulo: p.rotulo, valor: p.valor }))} />}
            {venda && <VendaResumo v={venda} />}
            <Notas notas={ng.notas} rotulo="Notas do cartão do closer" />
          </div>
        )}
      </div>
    </details>
  );
}

function VendaResumo({ v }: { v: NonNullable<NonNullable<LeadJornada["negocio"]>["venda"]> }) {
  const quem = v.pessoas.map((p) => p.nome).filter(Boolean);
  return (
    <div style={{ borderRadius: 8, padding: "8px 10px", background: "var(--card2, rgba(0,0,0,.03))", display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5 }}>
      <span style={{ color: tx.forte }}>
        <b>Venda {ROTULO_ESTADO_VENDA[v.estado ?? ""] ?? v.estado ?? ""}</b>
        {v.total != null && Number(v.total) > 0 ? ` · ${brl(Number(v.total))}` : ""}
        {v.consolidada_em ? ` · fechada em ${dataCurta(v.consolidada_em)}` : ""}
      </span>
      {v.itens.map((i, k) => (
        <span key={k} style={{ color: tx.medio }}>
          • {i.nome}{textoDatas(i.inicio, i.fim) ? ` · ${textoDatas(i.inicio, i.fim)}` : ""}{i.valor != null ? ` · ${brl(Number(i.valor))}` : ""}
        </span>
      ))}
      {quem.length > 0 && <span style={{ color: tx.medio }}>Quem vai: <b style={{ color: tx.forte }}>{quem.join(", ")}</b></span>}
      {v.condicao_obs && <span style={{ color: tx.medio }}>Condição especial: {v.condicao_obs}</span>}
      {v.observacoes && <span style={{ color: tx.medio, whiteSpace: "pre-wrap" }}>Observações: {v.observacoes}</span>}
    </div>
  );
}

/** A conversa do Comercial com o lead (WhatsApp + Direct), só leitura. */
function ConversaDoComercial({ leadId }: { leadId: string }) {
  const [msgs, setMsgs] = useState<MensagemComercial[] | null | undefined>(undefined);
  useEffect(() => {
    let vivo = true;
    void conversaDoComercial(leadId).then((m) => vivo && setMsgs(m));
    return () => { vivo = false; };
  }, [leadId]);

  if (msgs === undefined) return <p style={{ margin: 0, fontSize: 12.5, color: tx.fraco }}>Carregando a conversa…</p>;
  if (!msgs?.length) return <p style={{ margin: 0, fontSize: 12.5, color: tx.fraco }}>Não deu pra carregar a conversa.</p>;
  return (
    <div style={{ maxHeight: 340, overflowY: "auto", display: "flex", flexDirection: "column", gap: 6, padding: 8, borderRadius: 8, border: "1px solid var(--border)" }}>
      {msgs.map((m, k) => (
        <div key={k} style={{ alignSelf: m.cliente ? "flex-start" : "flex-end", maxWidth: "85%", borderRadius: 10, padding: "6px 9px", fontSize: 12.5,
          background: m.cliente ? "var(--card2, rgba(0,0,0,.04))" : "var(--rel-bg, rgba(14,116,144,.10))", color: tx.forte }}>
          <div style={{ fontSize: 11, color: tx.fraco }}>
            {m.cliente ? "Cliente" : primeiro(m.quem) || "Comercial"} · {m.canal === "instagram" ? "Direct" : "WhatsApp"} · {dataHora(m.em)}
          </div>
          <div style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{m.texto || "—"}</div>
        </div>
      ))}
    </div>
  );
}
