// src/fin/cartoes/CartoesPage.tsx
// -----------------------------------------------------------------------------
// CARTÕES DA EMPRESA (0330, Bruno 06/11/2026): "vamos cadastrar todos os
// cartões que hoje usamos … até mesmo para não estourarmos limites".
//
// Cada cartão com o limite total, o que já está usado (realizado + provisionado
// + parcelas futuras ainda não pagas) e o disponível, numa barra com a marca
// dos 80%. Virtual "filho" aparece embaixo do físico e divide o limite dele.
// Cadastrar/editar e mexer no limite: só quem configura (admin e gestor do
// Financeiro); o resto do Financeiro só vê. Nunca o número completo, CVV ou
// validade — só os 4 últimos dígitos.
// -----------------------------------------------------------------------------
import { useMemo, useState } from "react";
import { useQsAuth } from "@/contexts/QsAuthContext";
import { Aviso, Botao, Campo, Entrada, Etiqueta, Modal, Vazio } from "../ui";
import { NOME_BANDEIRA, NOME_TIPO, salvarCartao, type Bandeira, type Cartao, type CartaoForm, type TipoCartao } from "./api";
import { finalValido, lerNumero } from "./contas";
import { BarraLimite, brl, nomeCartao, podeConfigurarFin } from "./pecas";
import { useCadastros } from "./useCadastros";

interface Form {
  apelido: string; banco: string; bandeira: string; final: string; titular: string; tipo: TipoCartao; pai_id: string;
  limite: string; dia_fechamento: string; dia_vencimento: string; centro_custo_padrao_id: string; responsavel_id: string; ativo: boolean; obs: string;
}
const vazio: Form = { apelido: "", banco: "", bandeira: "", final: "", titular: "", tipo: "credito", pai_id: "", limite: "", dia_fechamento: "", dia_vencimento: "", centro_custo_padrao_id: "", responsavel_id: "", ativo: true, obs: "" };
const formDe = (c: Cartao): Form => ({
  apelido: c.apelido, banco: c.banco ?? "", bandeira: c.bandeira ?? "", final: c.final, titular: c.titular, tipo: c.tipo, pai_id: c.pai_id ?? "",
  limite: c.limite === null ? "" : String(c.limite).replace(".", ","), dia_fechamento: c.dia_fechamento ? String(c.dia_fechamento) : "",
  dia_vencimento: c.dia_vencimento ? String(c.dia_vencimento) : "", centro_custo_padrao_id: c.centro_custo_padrao_id ?? "", responsavel_id: c.responsavel_id ?? "",
  ativo: c.ativo, obs: c.obs ?? "",
});

function CartaoCard({ c, filhos, onAbrir, onGastos }: { c: Cartao; filhos: Cartao[]; onAbrir: (c: Cartao) => void; onGastos: (c: Cartao) => void }) {
  return (
    <article className="rel-card p-4 space-y-3" style={!c.ativo ? { opacity: 0.6 } : undefined} aria-label={nomeCartao(c)}>
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-[15px] font-bold truncate" style={{ color: "var(--ink)" }}>{c.apelido}</h2>
          <p className="text-[12.5px] tabular-nums" style={{ color: "var(--ink2)" }}>
            •••• {c.final} · {NOME_TIPO[c.tipo]}{c.bandeira ? ` · ${NOME_BANDEIRA[c.bandeira]}` : ""}{c.banco ? ` · ${c.banco}` : ""}
          </p>
          <p className="text-[12px]" style={{ color: "var(--ink3)" }}>
            {c.titular}{c.responsavel_nome ? ` · responsável: ${c.responsavel_nome}` : ""}
          </p>
        </div>
        {!c.ativo && <Etiqueta>Desativado</Etiqueta>}
      </div>
      {c.tipo !== "debito" && (
        <>
          <div className="grid grid-cols-3 gap-2 text-[12px]">
            <div><span className="block" style={{ color: "var(--ink3)" }}>Limite</span><b className="tabular-nums text-[13.5px]" style={{ color: "var(--ink)" }}>{brl(c.limite_total)}</b></div>
            <div><span className="block" style={{ color: "var(--ink3)" }}>Usado</span><b className="tabular-nums text-[13.5px]" style={{ color: "var(--ink)" }}>{brl(c.usado_realizado + c.usado_provisionado)}</b></div>
            <div><span className="block" style={{ color: "var(--ink3)" }}>Disponível</span><b className="tabular-nums text-[13.5px]" style={{ color: (c.disponivel ?? 0) < 0 ? "var(--err-ink)" : "var(--ink)" }}>{brl(c.disponivel)}</b></div>
          </div>
          <BarraLimite limite={c.limite_total} realizado={c.usado_realizado} provisionado={c.usado_provisionado} />
          <p className="text-[11.5px] tabular-nums" style={{ color: "var(--ink3)" }}>
            Realizado {brl(c.usado_realizado)} · provisionado {brl(c.usado_provisionado)}
            {c.fechamento_dia ? ` · fecha dia ${c.fechamento_dia}, vence dia ${c.vencimento_dia}` : ""}
            {c.pai_id ? ` · divide o limite do ${c.pai_apelido} (•••• ${c.pai_final})${c.limite ? `, sublimite ${brl(c.limite)}` : ""}` : ""}
          </p>
        </>
      )}
      {c.centro_custo_padrao_nome && <p className="text-[12px]" style={{ color: "var(--ink2)" }}>Centro de custo padrão: <b>{c.centro_custo_padrao_nome}</b></p>}
      {filhos.length > 0 && (
        <div className="rounded-lg p-2.5 space-y-2" style={{ background: "var(--card2)" }}>
          <p className="text-[11px] font-bold uppercase tracking-wide" style={{ color: "var(--ink3)" }}>Virtuais deste cartão</p>
          {filhos.map((f) => (
            <button key={f.id} type="button" onClick={() => onAbrir(f)} className="w-full text-left">
              <span className="text-[13px] font-semibold" style={{ color: "var(--ink)" }}>{f.apelido} •••• {f.final}</span>
              <span className="text-[12px] ml-2 tabular-nums" style={{ color: "var(--ink3)" }}>
                {f.limite ? `sublimite ${brl(f.limite)} · disponível ${brl(f.disponivel)}` : `usa ${brl(f.usado_realizado + f.usado_provisionado)} da conta`}
              </span>
            </button>
          ))}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Botao onClick={() => onGastos(c)}>Ver gastos</Botao>
        <Botao variante="fantasma" onClick={() => onAbrir(c)}>Detalhes</Botao>
      </div>
    </article>
  );
}

export default function CartoesPage({ onVerGastos }: { onVerGastos: (cartaoId: string) => void }) {
  const { currentUser } = useQsAuth();
  const pode = podeConfigurarFin(currentUser as never);
  const { cartoes, centros, pessoas, carregando, erro, recarregar } = useCadastros();
  const [verInativos, setVerInativos] = useState(false);
  const [aberto, setAberto] = useState<{ c: Cartao | null; f: Form } | null>(null);
  const [erroForm, setErroForm] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const pais = useMemo(() => cartoes.filter((c) => !c.pai_id && (verInativos || c.ativo)), [cartoes, verInativos]);
  const filhosDe = (id: string) => cartoes.filter((c) => c.pai_id === id && (verInativos || c.ativo));
  const totais = useMemo(() => {
    const contas = cartoes.filter((c) => c.ativo && !c.pai_id && c.tipo !== "debito");
    return {
      limite: contas.reduce((a, c) => a + (c.limite_total ?? 0), 0),
      usado: contas.reduce((a, c) => a + c.usado_realizado + c.usado_provisionado, 0),
      provisionado: contas.reduce((a, c) => a + c.usado_provisionado, 0),
      perto: cartoes.filter((c) => c.ativo && c.limite_total && (c.usado_realizado + c.usado_provisionado) / c.limite_total >= 0.8).length,
    };
  }, [cartoes]);

  async function salvar() {
    if (!aberto) return;
    const f = aberto.f;
    const limite = f.limite.trim() ? lerNumero(f.limite) : null;
    const fe = Number(f.dia_fechamento), ve = Number(f.dia_vencimento);
    const virtualFilho = f.tipo === "virtual" && !!f.pai_id;
    const comFatura = f.tipo !== "debito" && !virtualFilho;
    let falta: string | null = null;
    if (f.apelido.trim().length < 2) falta = "Dê um apelido ao cartão (ex.: Itaú Operacional).";
    else if (!finalValido(f.final)) falta = "Só os 4 ÚLTIMOS dígitos do cartão.";
    else if (f.titular.trim().length < 2) falta = "Diga o titular.";
    else if (comFatura && !(limite && limite > 0)) falta = "Diga o limite do cartão.";
    else if (limite !== null && !(limite > 0)) falta = "Limite inválido.";
    else if (comFatura && !(fe >= 1 && fe <= 31)) falta = "Dia de fechamento entre 1 e 31.";
    else if (comFatura && !(ve >= 1 && ve <= 31)) falta = "Dia de vencimento entre 1 e 31.";
    else if (/\d{12,}/.test(f.obs.replace(/[\s.-]/g, ""))) falta = "Não escreva o número do cartão na observação.";
    if (falta) { setErroForm(falta); return; }
    const linha: CartaoForm = {
      apelido: f.apelido.trim(), banco: f.banco.trim() || null, bandeira: (f.bandeira || null) as Bandeira | null, final: f.final.trim(), titular: f.titular.trim(),
      tipo: f.tipo, pai_id: f.tipo === "virtual" && f.pai_id ? f.pai_id : null, limite: f.tipo === "debito" ? null : limite,
      dia_fechamento: comFatura ? fe : null, dia_vencimento: comFatura ? ve : null,
      centro_custo_padrao_id: f.centro_custo_padrao_id || null, responsavel_id: f.responsavel_id || null, ativo: f.ativo, obs: f.obs.trim() || null,
    };
    setOcupado(true); setErroForm(null);
    try { await salvarCartao(aberto.c?.id ?? null, linha); setAberto(null); await recarregar(); }
    catch (e) { setErroForm(e instanceof Error ? e.message : "Não salvou."); } finally { setOcupado(false); }
  }

  const f = aberto?.f;
  const muda = <K extends keyof Form>(k: K, v: Form[K]) => setAberto((x) => (x ? { ...x, f: { ...x.f, [k]: v } } : x));
  const podePai = cartoes.filter((c) => !c.pai_id && c.tipo !== "debito" && c.id !== aberto?.c?.id);
  const soLeitura = !pode;

  return (
    <div className="max-w-[1150px] space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex-1 min-w-[240px]">
          <h1 className="text-[22px] font-bold" style={{ color: "var(--ink)" }}>Cartões da empresa</h1>
          <p className="text-[13px] mt-0.5" style={{ color: "var(--ink2)" }}>
            Limite, quanto já está usado (compras + provisões + parcelas futuras) e quanto sobra. Pagar a fatura libera o limite.
          </p>
        </div>
        <label className="flex items-center gap-1.5 text-[13px]" style={{ color: "var(--ink2)" }}>
          <input type="checkbox" checked={verInativos} onChange={(e) => setVerInativos(e.target.checked)} /> Mostrar desativados
        </label>
        {pode && <Botao variante="primario" onClick={() => { setErroForm(null); setAberto({ c: null, f: vazio }); }}>Novo cartão</Botao>}
      </div>

      {!pode && <Aviso>Cadastrar cartão e mudar limite é com quem configura o Financeiro (gestor ou admin). Você vê os limites e lança os gastos.</Aviso>}
      {erro && <Aviso tom="erro">{erro}</Aviso>}

      {cartoes.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="rel-card p-3"><p className="text-[12px]" style={{ color: "var(--ink3)" }}>Limite somado</p><p className="text-[16px] font-bold tabular-nums" style={{ color: "var(--ink)" }}>{brl(totais.limite)}</p></div>
          <div className="rel-card p-3"><p className="text-[12px]" style={{ color: "var(--ink3)" }}>Usado</p><p className="text-[16px] font-bold tabular-nums" style={{ color: "var(--ink)" }}>{brl(totais.usado)}</p></div>
          <div className="rel-card p-3"><p className="text-[12px]" style={{ color: "var(--ink3)" }}>Provisionado</p><p className="text-[16px] font-bold tabular-nums" style={{ color: "var(--ink)" }}>{brl(totais.provisionado)}</p></div>
          <div className="rel-card p-3"><p className="text-[12px]" style={{ color: "var(--ink3)" }}>Perto do limite (80%+)</p><p className="text-[16px] font-bold tabular-nums" style={{ color: totais.perto ? "var(--warn-ink)" : "var(--ink)" }}>{totais.perto}</p></div>
        </div>
      )}

      {carregando ? <p className="text-sm" style={{ color: "var(--ink3)" }}>Carregando…</p> : !pais.length ? (
        <Vazio titulo="Nenhum cartão cadastrado" texto={pode ? "Cadastre os cartões que a empresa usa hoje: apelido, os 4 últimos dígitos, limite e os dias de fechamento e vencimento." : "Peça pra quem configura o Financeiro cadastrar os cartões da empresa."}
          acao={pode ? <Botao variante="primario" onClick={() => setAberto({ c: null, f: vazio })}>Cadastrar o primeiro cartão</Botao> : undefined} />
      ) : (
        <div className="grid md:grid-cols-2 gap-3">
          {pais.map((c) => (
            <CartaoCard key={c.id} c={c} filhos={filhosDe(c.id)} onGastos={(x) => onVerGastos(x.id)}
              onAbrir={(x) => { setErroForm(null); setAberto({ c: x, f: formDe(x) }); }} />
          ))}
        </div>
      )}

      <Modal aberto={!!aberto} titulo={aberto?.c ? (soLeitura ? nomeCartao(aberto.c) : "Editar cartão") : "Novo cartão"} onFechar={() => setAberto(null)} largura={640}
        rodape={<>
          <Botao variante="fantasma" onClick={() => setAberto(null)}>{soLeitura ? "Fechar" : "Cancelar"}</Botao>
          {!soLeitura && <Botao variante="primario" disabled={ocupado} onClick={() => void salvar()}>{ocupado ? "Salvando…" : "Salvar cartão"}</Botao>}
        </>}>
        {f && (
          <fieldset disabled={soLeitura} className="space-y-3">
            <Aviso>Guarde só os <b>4 últimos dígitos</b>. Nunca o número completo, o CVV ou a validade.</Aviso>
            <div className="grid sm:grid-cols-2 gap-3">
              <Campo rotulo="Apelido *"><Entrada value={f.apelido} maxLength={60} onChange={(e) => muda("apelido", e.target.value)} placeholder="Ex.: Itaú Operacional" /></Campo>
              <Campo rotulo="4 últimos dígitos *"><Entrada value={f.final} inputMode="numeric" maxLength={4} onChange={(e) => muda("final", e.target.value.replace(/\D/g, "").slice(0, 4))} placeholder="1234" /></Campo>
            </div>
            <div className="grid sm:grid-cols-3 gap-3">
              <Campo rotulo="Tipo *">
                <select className="rel-input" value={f.tipo} onChange={(e) => muda("tipo", e.target.value as TipoCartao)}>
                  {(Object.entries(NOME_TIPO) as [TipoCartao, string][]).map(([k, n]) => <option key={k} value={k}>{n}</option>)}
                </select>
              </Campo>
              <Campo rotulo="Banco"><Entrada value={f.banco} maxLength={60} onChange={(e) => muda("banco", e.target.value)} placeholder="Ex.: Itaú" /></Campo>
              <Campo rotulo="Bandeira">
                <select className="rel-input" value={f.bandeira} onChange={(e) => muda("bandeira", e.target.value)}>
                  <option value="">—</option>
                  {(Object.entries(NOME_BANDEIRA) as [Bandeira, string][]).map(([k, n]) => <option key={k} value={k}>{n}</option>)}
                </select>
              </Campo>
            </div>
            {f.tipo === "virtual" && (
              <Campo rotulo="É virtual de qual cartão físico?" dica="Se escolher, ele divide o limite e a fatura do físico. Deixe vazio se o virtual tem limite e fatura próprios.">
                <select className="rel-input" value={f.pai_id} onChange={(e) => muda("pai_id", e.target.value)}>
                  <option value="">— tem fatura própria —</option>
                  {podePai.map((c) => <option key={c.id} value={c.id}>{nomeCartao(c)}</option>)}
                </select>
              </Campo>
            )}
            <Campo rotulo="Titular *"><Entrada value={f.titular} maxLength={80} onChange={(e) => muda("titular", e.target.value)} placeholder="Nome impresso no cartão / empresa" /></Campo>
            {f.tipo !== "debito" && (
              <div className="grid grid-cols-3 gap-3">
                <Campo rotulo={f.tipo === "virtual" && f.pai_id ? "Sublimite (opcional)" : "Limite (R$) *"}>
                  <Entrada inputMode="decimal" value={f.limite} onChange={(e) => muda("limite", e.target.value)} placeholder="0,00" />
                </Campo>
                {!(f.tipo === "virtual" && f.pai_id) && <>
                  <Campo rotulo="Fecha dia *"><Entrada type="number" min={1} max={31} value={f.dia_fechamento} onChange={(e) => muda("dia_fechamento", e.target.value)} /></Campo>
                  <Campo rotulo="Vence dia *"><Entrada type="number" min={1} max={31} value={f.dia_vencimento} onChange={(e) => muda("dia_vencimento", e.target.value)} /></Campo>
                </>}
              </div>
            )}
            <div className="grid sm:grid-cols-2 gap-3">
              <Campo rotulo="Centro de custo padrão" dica="Sugestão ao lançar; dá pra trocar em cada gasto.">
                <select className="rel-input" value={f.centro_custo_padrao_id} onChange={(e) => muda("centro_custo_padrao_id", e.target.value)}>
                  <option value="">—</option>
                  {centros.filter((c) => c.ativo || c.id === f.centro_custo_padrao_id).map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
                </select>
              </Campo>
              <Campo rotulo="Responsável pelo cartão">
                <select className="rel-input" value={f.responsavel_id} onChange={(e) => muda("responsavel_id", e.target.value)}>
                  <option value="">—</option>
                  {pessoas.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </Campo>
            </div>
            <Campo rotulo="Observação"><Entrada value={f.obs} maxLength={500} onChange={(e) => muda("obs", e.target.value)} /></Campo>
            {aberto?.c && (
              <label className="flex items-center gap-2 text-[13px]" style={{ color: "var(--ink)" }}>
                <input type="checkbox" checked={f.ativo} onChange={(e) => muda("ativo", e.target.checked)} /> Cartão ativo (desmarque pra parar de usar; o histórico fica)
              </label>
            )}
            {erroForm && <Aviso tom="erro">{erroForm}</Aviso>}
          </fieldset>
        )}
      </Modal>
    </div>
  );
}
