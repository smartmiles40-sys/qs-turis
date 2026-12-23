// src/expedicoes/passageiros/blocos.tsx
// Blocos do passageiro reusados na gaveta e no perfil completo (app antigo:
// PassaporteAnexo.tsx, "Quarto e acompanhante", "Perfil & conexões",
// PasseiosOpcionaisCompra.tsx, ExtensoesCompra.tsx, MudarExpedicao.tsx).
import { useEffect, useRef, useState } from "react";
import { Botao } from "@/rel/ui";
import { useExp } from "../contexto";
import { listarExpedicoes, supabase } from "../lib/banco";
import { conferirAcompanhante } from "../lib/rooming/acompanhante";
import { formatDate } from "../lib/utils";
import type { AlocacaoQuartoRow, ArquivoRow, ExpedicaoRow, PassageiroRow, QuartoRow } from "../lib/database";
import {
  atualizarPassageiro, enviarArquivo, extensoesComPacote, estenderViagem, marcarExtensao, marcarPasseio, moverPassageiro, passeiosDoPax,
  type ItemCompra,
} from "./dados";
import { useVerArquivo } from "./pecas";
import type { ExtensaoDoPax } from "./dados";
import { soDigitosCpf } from "../lib/cpf";
import { SenhaExpedamigo } from "../paginas/_globais/PessoaGaveta";
import BotaoWhatsAppAcesso from "../expedamigo/BotaoWhatsAppAcesso";

export function Bloco({ titulo, children, dica }: { titulo: string; children: React.ReactNode; dica?: string }) {
  return (
    <section className="rounded-xl p-3.5" style={{ border: "1px solid var(--line)" }}>
      <h4 className="text-[13px] font-bold" style={{ color: "var(--ink)" }}>{titulo}</h4>
      {dica && <p className="text-[11.5px] mt-0.5" style={{ color: "var(--ink3)" }}>{dica}</p>}
      <div className="mt-2">{children}</div>
    </section>
  );
}

/** Passaporte: 1 por pessoa (passageiros.passaporte_arquivo_id, propaga entre as reservas). */
export function PassaporteAnexo({ exp, pax, arquivos, onMudou }: { exp: ExpedicaoRow; pax: PassageiroRow; arquivos: ArquivoRow[]; onMudou: () => void }) {
  const { avisar, somenteLeitura } = useExp();
  const { ver, visor } = useVerArquivo();
  const input = useRef<HTMLInputElement>(null);
  const [enviando, setEnviando] = useState(false);
  const arq = pax.passaporte_arquivo_id ? arquivos.find((a) => a.id === pax.passaporte_arquivo_id) : null;
  return (
    <div className="flex flex-wrap items-center gap-2 text-[13px]">
      <span className="font-semibold" style={{ color: "var(--ink)" }}>Passaporte:</span>
      {pax.passaporte_arquivo_id ? (
        <>
          <span style={{ color: "#166534" }}>✓ Anexado</span>
          {arq && <button className="underline" style={{ color: "var(--rel-ink)" }} onClick={() => void ver(arq)}>Ver</button>}
          {!somenteLeitura && <button style={{ color: "var(--err-ink)" }} onClick={async () => {
            try { await atualizarPassageiro(pax.id, { passaporte_arquivo_id: null }); onMudou(); } catch (e) { avisar(e instanceof Error ? e.message : "Erro", "erro"); }
          }}>Remover</button>}
        </>
      ) : somenteLeitura ? <span style={{ color: "var(--ink3)" }}>não anexado</span> : (
        <>
          <input ref={input} type="file" accept="image/*,application/pdf" className="hidden" onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            setEnviando(true);
            try {
              const a = await enviarArquivo(f, { expedicaoId: exp.id, passageiroId: pax.id, categoria: "Documentos pessoais", descricao: "Passaporte — prontidão" });
              await atualizarPassageiro(pax.id, { passaporte_arquivo_id: a.id });
              avisar("Passaporte anexado — disponível em todas as expedições do passageiro.");
              onMudou();
            } catch (er) { avisar(er instanceof Error ? er.message : "Erro ao anexar", "erro"); }
            finally { setEnviando(false); e.target.value = ""; }
          }} />
          <Botao disabled={enviando} onClick={() => input.current?.click()}>{enviando ? "Enviando…" : "Anexar passaporte"}</Botao>
        </>
      )}
      {visor}
    </div>
  );
}

export function QuartoAcompanhante({ pax, quartos, alocacoes, todos }: { pax: PassageiroRow; quartos: QuartoRow[]; alocacoes: AlocacaoQuartoRow[]; todos: PassageiroRow[] }) {
  const meusQuartos = alocacoes.filter((a) => a.passageiro_id === pax.id).map((a) => quartos.find((q) => q.id === a.quarto_id)).filter((q): q is QuartoRow => !!q);
  const ids = new Set(meusQuartos.map((q) => q.id));
  const companheiros = [...new Set(alocacoes.filter((a) => ids.has(a.quarto_id) && a.passageiro_id !== pax.id)
    .map((a) => todos.find((p) => p.id === a.passageiro_id)?.nome_completo).filter((n): n is string => !!n))];
  const conf = meusQuartos.length ? conferirAcompanhante(pax.acompanhante_nome, companheiros) : "sem_indicacao";
  return (
    <div className="text-[13px] space-y-2" style={{ color: "var(--ink2)" }}>
      <div>
        <p className="text-[11.5px] font-semibold uppercase tracking-wide" style={{ color: "var(--ink3)" }}>Alocado no Rooming</p>
        {meusQuartos.length ? (
          <>
            <ul>{meusQuartos.map((q) => <li key={q.id}>{q.hotel_cidade || "Hotel"} · Quarto {q.numero} ({q.tipo})</li>)}</ul>
            <p>{companheiros.length ? `Divide com: ${companheiros.join(", ")}` : "Sozinho no quarto"}</p>
          </>
        ) : <p>Ainda não alocado em nenhum quarto (aba Rooming).</p>}
      </div>
      <div>
        <p className="text-[11.5px] font-semibold uppercase tracking-wide" style={{ color: "var(--ink3)" }}>Indicado na inscrição</p>
        {pax.acompanhante_nome ? (
          <>
            <p>Acompanhante(s): {pax.acompanhante_nome}</p>
            {pax.acompanhante_vinculo && <p>Vínculo: {pax.acompanhante_vinculo}</p>}
            {pax.acompanhante_divide_quarto && <p>Dividir quarto/cama: {pax.acompanhante_divide_quarto}</p>}
            {pax.acompanhante_dividir_com && <p>Prefere dividir com: {pax.acompanhante_dividir_com}</p>}
          </>
        ) : <p>🧍 Viaja sozinho — não indicou acompanhante</p>}
        {conf === "bate" && <p style={{ color: "#166534" }}>✓ Bate — está no mesmo quarto que o indicado.</p>}
        {conf === "nao_bate" && <p style={{ color: "#C2410C" }}>⚠ Não bate — o acompanhante indicado não está neste quarto.</p>}
      </div>
    </div>
  );
}

export function PerfilConexoes({ pax, fotoUrl }: { pax: PassageiroRow; fotoUrl?: string | null }) {
  const pv = pax.perfil_viajante ?? {};
  const itens: [string, string | undefined][] = [
    ["Profissão", pv.profissao], ["Como se descreve em grupo", pv.descricao_grupo], ["O que mais te anima", pv.anima_expedicao],
    ["Significado da expedição", pv.significado], ["Instagram", pv.instagram], ["Camiseta", pv.camiseta], ["Música preferida", pv.musica],
  ];
  const preenchidos = itens.filter(([, v]) => v && v.trim());
  if (!preenchidos.length && !fotoUrl) return null;
  return (
    <Bloco titulo="Perfil & conexões">
      <div className="flex gap-3">
        {fotoUrl && <img src={fotoUrl} alt="" className="w-24 h-24 rounded-xl object-cover flex-shrink-0" />}
        <dl className="text-[13px] space-y-1">
          {preenchidos.map(([r, v]) => <div key={r}><dt className="text-[11.5px]" style={{ color: "var(--ink3)" }}>{r}</dt><dd style={{ color: "var(--ink)" }}>{v}</dd></div>)}
        </dl>
      </div>
    </Bloco>
  );
}

function ListaCompras({ titulo, dica, carregar, marcar, rotuloMarcado }: {
  titulo: string; dica: string; carregar: () => Promise<ItemCompra[]>; marcar: (id: string, v: boolean) => Promise<void>; rotuloMarcado: string;
}) {
  const { somenteLeitura, avisar } = useExp();
  const [itens, setItens] = useState<ItemCompra[] | null>(null);
  useEffect(() => { carregar().then(setItens).catch(() => setItens([])); }, [carregar]);
  if (!itens || itens.length === 0) return null;
  return (
    <Bloco titulo={titulo} dica={dica}>
      <ul className="space-y-1.5">
        {itens.map((i) => (
          <li key={i.id}>
            <label className="flex items-start gap-2 text-[13px]">
              <input type="checkbox" className="mt-0.5" checked={i.marcado} disabled={somenteLeitura} onChange={async (e) => {
                const v = e.target.checked;
                setItens((l) => l!.map((x) => (x.id === i.id ? { ...x, marcado: v } : x)));
                try { await marcar(i.id, v); } catch (er) {
                  setItens((l) => l!.map((x) => (x.id === i.id ? { ...x, marcado: !v } : x)));
                  avisar(er instanceof Error ? er.message : "Erro", "erro");
                }
              }} />
              <span className="flex-1">
                <span style={{ color: "var(--ink)" }}>{i.titulo}</span>
                {i.detalhe && <span className="block text-[11.5px]" style={{ color: "var(--ink3)" }}>{i.detalhe}</span>}
              </span>
              {i.marcado && <span className="text-[11.5px] font-semibold" style={{ color: "#166534" }}>{rotuloMarcado} ✓</span>}
            </label>
          </li>
        ))}
      </ul>
    </Bloco>
  );
}

export function PasseiosEExtensoes({ exp, pax, onMudou }: { exp: ExpedicaoRow; pax: PassageiroRow; onMudou?: () => void }) {
  const [cargaP] = useState(() => () => passeiosDoPax(exp.id, pax.id));
  return (
    <>
      <ListaCompras titulo="✨ Passeios opcionais" rotuloMarcado="comprou" carregar={cargaP} marcar={(id, v) => marcarPasseio(pax.id, id, v)}
        dica='Marque o que o passageiro comprou. O passeio marcado aparece "confirmado" no portal dele (no lugar do dia livre).' />
      <ExtensaoDaViagem exp={exp} pax={pax} onMudou={onMudou} />
    </>
  );
}

/** Abre o pacote personalizado (ficha da viagem do Rel) na área em que a pessoa está. */
function linkPacote(viagemId: string) {
  const area = window.location.hash.startsWith("#rel") ? "rel" : "ops";
  return `#${area}/viagem/${encodeURIComponent(viagemId)}`;
}

/**
 * 10/12 (Bruno, 0522): "quando um cliente no último dia vai fazer outro itinerário
 * (extensão pra um pacote personalizado), isso tem que estar em algum lugar e dentro
 * das expedições também". A extensão é a do sistema antigo (só quem contratou vê os
 * dias/voos/hotel dela no app) e agora ganha um PACOTE PERSONALIZADO ligado, que
 * aparece em Pacotes pro Relacionamento montar voos/hotel/vouchers.
 */
export function ExtensaoDaViagem({ exp, pax, onMudou }: { exp: ExpedicaoRow; pax: PassageiroRow; onMudou?: () => void }) {
  const { somenteLeitura, avisar } = useExp();
  const [lista, setLista] = useState<ExtensaoDoPax[] | null>(null);
  const [form, setForm] = useState<{ nome: string; de: string; ate: string; descricao: string } | null>(null);
  const [indo, setIndo] = useState<string | null>(null);
  const carregar = () => extensoesComPacote(exp.id, pax.id).then(setLista).catch(() => setLista([]));
  useEffect(() => { void carregar(); }, [exp.id, pax.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!lista) return null;
  if (somenteLeitura && !lista.some((e) => e.marcado)) return null;

  const estender = async (chave: string, o: Parameters<typeof estenderViagem>[0]) => {
    setIndo(chave);
    try {
      const r = await estenderViagem(o);
      avisar(r.sem_cliente
        ? "Extensão criada. O pacote saiu sem cliente: o passageiro não tem ficha no Relacionamento (ligue pelo perfil do cliente)."
        : "Extensão salva — o pacote personalizado já aparece em Pacotes");
      setForm(null);
      await carregar();
      onMudou?.();
    } catch (e) { avisar(e instanceof Error ? e.message : "Erro", "erro"); }
    finally { setIndo(null); }
  };
  const periodo = (e: ExtensaoDoPax) => e.de || e.ate ? `${e.de ? formatDate(e.de) : "?"} → ${e.ate ? formatDate(e.ate) : "a definir"}` : null;

  return (
    <Bloco titulo="↪ Extensão da viagem"
      dica="Quando o passageiro não volta com o grupo e segue para outro roteiro (ex.: no último dia vai para um pacote personalizado). Cria a extensão nesta expedição e um pacote personalizado ligado, que aparece em Pacotes para o Relacionamento montar voos, hotel e vouchers. Dias e voos da extensão só aparecem no app de quem contratou.">
      {lista.length > 0 && (
        <ul className="space-y-2 mb-2">
          {lista.map((e) => (
            <li key={e.id} className="flex items-start gap-2 text-[13px]">
              <input type="checkbox" className="mt-0.5" checked={e.marcado} disabled={somenteLeitura || indo !== null} aria-label={`Contratou ${e.nome}`}
                onChange={async (ev) => {
                  const v = ev.target.checked;
                  setIndo(e.id);
                  try { await marcarExtensao(pax.id, e.id, v); await carregar(); onMudou?.(); }
                  catch (er) { avisar(er instanceof Error ? er.message : "Erro", "erro"); }
                  finally { setIndo(null); }
                }} />
              <span className="flex-1 min-w-0">
                <span style={{ color: "var(--ink)" }}>{e.nome}</span>
                <span className="block text-[11.5px]" style={{ color: "var(--ink3)" }}>
                  {[periodo(e), `${e.quantos} ${e.quantos === 1 ? "passageiro" : "passageiros"}`, e.descricao].filter(Boolean).join(" · ")}
                </span>
              </span>
              {e.viagemId
                ? <a href={linkPacote(e.viagemId)} className="text-[12px] font-semibold underline whitespace-nowrap" style={{ color: "var(--accent, #1d4ed8)" }}>Pacote personalizado ↗</a>
                : e.marcado && !somenteLeitura && (
                  <button className="text-[12px] underline whitespace-nowrap" style={{ color: "var(--ink2)" }} disabled={indo !== null}
                    onClick={() => estender(e.id, { paxId: pax.id, extensaoId: e.id })}>{indo === e.id ? "Criando…" : "Criar pacote"}</button>
                )}
            </li>
          ))}
        </ul>
      )}
      {!somenteLeitura && !form && (
        <Botao onClick={() => setForm({ nome: "", de: exp.data_retorno ?? "", ate: "", descricao: "" })}>+ Estende a viagem</Botao>
      )}
      {form && (
        <div className="grid gap-2 mt-1" style={{ gridTemplateColumns: "1fr 1fr" }}>
          <label className="text-[12px] col-span-2" style={{ gridColumn: "1 / -1" }}>Para onde vai (nome da extensão)
            <input className="rel-input w-full" autoFocus value={form.nome} placeholder="Ex.: Extensão Maldivas" onChange={(ev) => setForm({ ...form, nome: ev.target.value })} />
          </label>
          <label className="text-[12px]">Sai do grupo em
            <input type="date" className="rel-input w-full" value={form.de} onChange={(ev) => setForm({ ...form, de: ev.target.value })} />
          </label>
          <label className="text-[12px]">Volta em
            <input type="date" className="rel-input w-full" value={form.ate} min={form.de || undefined} onChange={(ev) => setForm({ ...form, ate: ev.target.value })} />
          </label>
          <label className="text-[12px]" style={{ gridColumn: "1 / -1" }}>Observação (opcional)
            <input className="rel-input w-full" value={form.descricao} onChange={(ev) => setForm({ ...form, descricao: ev.target.value })} />
          </label>
          <div className="flex gap-2" style={{ gridColumn: "1 / -1" }}>
            <Botao variante="primario" disabled={!form.nome.trim() || indo !== null}
              onClick={() => estender("novo", { paxId: pax.id, nome: form.nome.trim(), de: form.de, ate: form.ate, descricao: form.descricao })}>
              {indo === "novo" ? "Criando…" : "Criar extensão e pacote"}
            </Botao>
            <Botao variante="fantasma" onClick={() => setForm(null)}>Cancelar</Botao>
          </div>
        </div>
      )}
    </Bloco>
  );
}

/** "Mudar de expedição" — corrige a expedição sem perder os dados (leva arquivos, voos próprios e compras equivalentes). */
export function MudarExpedicao({ exp, pax, onMovido }: { exp: ExpedicaoRow; pax: PassageiroRow; onMovido: (novaId: string) => void }) {
  const { avisar, somenteLeitura } = useExp();
  const [aberto, setAberto] = useState(false);
  const [lista, setLista] = useState<ExpedicaoRow[]>([]);
  const [alvo, setAlvo] = useState("");
  const [indo, setIndo] = useState(false);
  if (somenteLeitura) return null;
  if (!aberto) {
    return <button className="text-[12.5px] underline" style={{ color: "var(--ink2)" }} title="Corrigir a expedição sem perder os dados"
      onClick={async () => {
        setAberto(true);
        try { setLista((await listarExpedicoes(exp.tipo === "pacote" ? "pacote" : "expedicao")).filter((e) => e.id !== exp.id).sort((a, b) => a.data_embarque.localeCompare(b.data_embarque))); }
        catch { setLista([]); }
      }}>Mudar de expedição</button>;
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <select className="rel-input" style={{ maxWidth: 260 }} value={alvo} onChange={(e) => setAlvo(e.target.value)} aria-label="Mover para">
        <option value="">Mover para…</option>
        {lista.map((e) => <option key={e.id} value={e.id}>{e.nome} · {formatDate(e.data_embarque)}</option>)}
      </select>
      <Botao variante="primario" disabled={!alvo || indo} onClick={async () => {
        setIndo(true);
        try { await moverPassageiro(pax.id, alvo); avisar("Passageiro movido de expedição — dados preservados"); onMovido(alvo); }
        catch (e) { avisar(e instanceof Error ? e.message : "Erro", "erro"); } finally { setIndo(false); }
      }}>{indo ? "Movendo…" : "Mover"}</Botao>
      <Botao variante="fantasma" onClick={() => setAberto(false)}>Cancelar</Botao>
    </div>
  );
}

/**
 * Liberação no portal do viajante (só admin) + acesso (app antigo: ExpedamigoPainel).
 * 05/11 (porte do f6326c6): liberar NÃO gera mais senha provisória — o 1º acesso vai
 * pelo LINK MÁGICO (botão WhatsApp/Copiar, gerado no servidor); reset no bloco abaixo.
 */
export function LiberarExpedAmigo({ pax, onMudou }: { pax: PassageiroRow; onMudou: () => void }) {
  const { avisar, somenteLeitura } = useExp();
  const [lib, setLib] = useState(Boolean(pax.liberado_expedamigo));
  const [recarga, setRecarga] = useState(0);
  const cpfOk = soDigitosCpf(pax.cpf ?? "").length === 11;
  return (
    <Bloco titulo="ExpedAmigo (portal do viajante)">
      <div className="flex items-center gap-3 text-[13px]">
        <span className="flex-1" style={{ color: lib ? "#166534" : "var(--ink2)" }}>{lib ? "Liberado — aparece no portal do viajante" : "Não liberado — oculto no portal"}</span>
        {/* 23/12: Liberar/Bloquear escreve em passageiros, e a RLS (exp_pode_escrever + não
            só-leitura) recusa de quem só lê. O Relacionamento não precisa dele: gerar o link
            já libera o portal no servidor. Sem isto, o botão apareceria só pra dar erro. */}
        {!somenteLeitura && <Botao onClick={async () => {
          const v = !lib; setLib(v);
          try { await atualizarLiberado(pax.id, v); }
          catch (e) { setLib(!v); avisar(e instanceof Error ? e.message : "Erro", "erro"); return; }
          setRecarga((n) => n + 1);
          onMudou();
        }}>{lib ? "Bloquear" : "Liberar ExpedAmigo"}</Botao>}
      </div>
      {cpfOk ? (
        <>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-[12.5px]">
            <span style={{ color: "var(--ink2)" }}>Link de acesso (libera o portal e a pessoa cria a senha):</span>
            <BotaoWhatsAppAcesso passageiroId={pax.id} nome={pax.nome_completo} telefone={pax.telefone}
              onAviso={(t, tom) => avisar(t, tom)} onGerado={(r) => { if (r.liberado && !lib) { setLib(true); onMudou(); } setRecarga((n) => n + 1); }} />
          </div>
          <SenhaExpedamigo cpf={pax.cpf} recarga={recarga} />
        </>
      ) : <p className="text-[11.5px] mt-2" style={{ color: "var(--ink3)" }}>Sem CPF válido — o login do portal é o CPF.</p>}
    </Bloco>
  );
}

async function atualizarLiberado(id: string, v: boolean) {
  const { error } = await supabase.from("passageiros").update({ liberado_expedamigo: v }).eq("id", id);
  if (error) throw new Error(error.message);
}
