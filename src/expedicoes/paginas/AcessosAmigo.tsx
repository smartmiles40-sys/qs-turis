// src/expedicoes/paginas/AcessosAmigo.tsx
// "Acessos ao ExpedAmigo" (app antigo: app/(app)/acessos-expedamigo + as ações de
// senha por CPF e o link de 1º acesso /a/<codigo> do onboarding diário).
// Aba 1 — registro de acessos (só leitura), paginado no banco desde 09/12 (0516).
// Aba 2 — LINK MÁGICO (05/11, porte do f6326c6 do antigo): o 1º acesso e o reset são
// por link /a/<codigo> — a pessoa abre e cria a própria senha. A senha provisória
// aleatória foi aposentada (só aparece se ainda existir uma antiga). O código é gravado
// pelo SERVIDOR (api/_expAcesso.js); com o espelho ligado (modo validação) gerar fica
// desligado. Botão WhatsApp = expedamigo/BotaoWhatsAppAcesso.tsx (porte do e3816fa).
// Aba 3 — masters do portal (0319), antes lista fixa no código do antigo.
// acesso_senhas/acesso_links não têm policy: leitura pela exp_amigo_estado (0164).
// O link aponta pro app ANTIGO (os portais ficaram lá) — ver PORTAL_ANTIGO_URL.
import { useCallback, useEffect, useMemo, useState } from "react";
import { Botao, Aviso } from "@/rel/ui";
import { useExp } from "../contexto";
import { Abas, Busca, Carregando, Cartao, Selo, type Tom } from "../ui";
import { supabase, lerTudo, listarExpedicoes } from "../lib/banco";
import { formatDate, formatDateTime } from "../lib/utils";
import { formatarCpf, soDigitosCpf } from "../lib/cpf";
import type { ExpedamigoAcessoRow, ExpedicaoRow } from "../lib/database";
import { copiar, rpc, useEhAdminExp } from "./_admin/comum";
import { montarMensagemOnboarding } from "../expedamigo/acessoAmigo";
import { ModoValidacaoErro, pedirLinkAmigo, useModoValidacaoAmigo, type LinkAmigo } from "../expedamigo/servidor";
import BotaoWhatsAppAcesso from "../expedamigo/BotaoWhatsAppAcesso";
import MastersPortal from "../expedamigo/MastersPortal";
import AvisoModoValidacao from "../expedamigo/AvisoModoValidacao";

const EVENTOS: { id: ExpedamigoAcessoRow["evento"]; rotulo: string; tom: Tom }[] = [
  { id: "primeiro_acesso", rotulo: "1º acesso", tom: "ok" },
  // 25/11 no antigo (f77fa36): o formulário de inscrição preenchido também entra no registro
  { id: "formulario_preenchido", rotulo: "Preencheu formulário", tom: "ok" },
  { id: "login", rotulo: "Login", tom: "lista" },
  { id: "viagem_aberta", rotulo: "Abriu viagem", tom: "aviso" },
  { id: "download_pdf", rotulo: "Baixou PDF", tom: "ok" },
  { id: "download_voucher", rotulo: "Baixou voucher", tom: "ok" },
];

type Pax = { id: string; cpf: string | null; nome_completo: string; expedicao_id: string | null; telefone: string | null; liberado_expedamigo: boolean; status_reserva: string; created_at: string };

/** Mensagem de boas-vindas (o texto mora em expedamigo/acessoAmigo.ts; mantido por compatibilidade). */
export function montarMensagem(nome: string, exp: { tipo?: string | null; nome: string } | undefined, link: string): string {
  return montarMensagemOnboarding(nome, exp, link);
}

export default function AcessosAmigo() {
  const ehAdmin = useEhAdminExp();
  const { podeDecidirInscricao } = useExp();
  const [aba, setAba] = useState<"registro" | "senha" | "masters">("registro");
  // 09/12: o registro pagina no banco (0516); os passageiros só carregam na aba do link.
  const [pax, setPax] = useState<Pax[] | null>(null);
  const [exps, setExps] = useState<Map<string, ExpedicaoRow>>(new Map());
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    listarExpedicoes().then((ex) => setExps(new Map(ex.map((e) => [e.id, e])))).catch(() => { /* filtro fica só com "Todas" */ });
  }, []);
  const carregarPax = useCallback(async () => {
    try {
      setPax(await lerTudo<Pax>("passageiros", (q) => q.not("cpf", "is", null), "id,cpf,nome_completo,expedicao_id,telefone,liberado_expedamigo,status_reserva,created_at"));
      setErro(null);
    } catch (e) { setErro(e instanceof Error ? e.message : "Erro ao carregar"); }
  }, []);
  useEffect(() => { if (aba === "senha" && !pax) void carregarPax(); }, [aba, pax, carregarPax]);

  return (
    <div className="space-y-4">
      <header>
        <h1 className="text-[20px] font-bold" style={{ color: "var(--ink)" }}>Acessos ao Portal do Viajante</h1>
        <p className="text-[13px] mt-0.5" style={{ color: "var(--ink3)" }}>
          Registro de quem criou o acesso (1º acesso pelo link), entrou no portal, abriu uma viagem e baixou arquivos. Só CPF, evento e data/hora (sem IP/dispositivo).
        </p>
      </header>
      <Abas abas={[{ id: "registro", rotulo: "Registro de acessos" }, { id: "senha", rotulo: "Link de acesso (link mágico)" }, { id: "masters", rotulo: "Masters do portal" }]} ativa={aba} onTrocar={setAba} />
      {aba === "registro" ? <Registro exps={exps} />
        : ehAdmin === null ? <Carregando />
        : aba === "masters" ? <MastersPortal podeEditar={ehAdmin} />
        : !(ehAdmin || podeDecidirInscricao) ? <Aviso>Só admin das Expedições, Operações e Relacionamento geram o link de acesso do ExpedAmigo.</Aviso>
        : erro ? <Aviso tom="erro">{erro}</Aviso>
        : !pax ? <Carregando />
        : <SenhaELink pax={pax} exps={exps} ehAdmin={ehAdmin} onMudou={carregarPax} />}
    </div>
  );
}

// 09/12 (Bruno: "tá demorando muito pra carregar tudo, tem que ter página 1 e etc."):
// o banco devolve só a página (50) já com nome, viagem e as contagens — exp_acessos_pagina /
// exp_acessos_pessoas (0516). Visões: cada acesso · por pessoa (quem foi liberado e não entrou).
type Periodo = "hoje" | "7d" | "30d" | "tudo";
const PERIODOS: { id: Periodo; rotulo: string }[] = [
  { id: "hoje", rotulo: "Hoje" }, { id: "7d", rotulo: "7 dias" }, { id: "30d", rotulo: "30 dias" }, { id: "tudo", rotulo: "Tudo" },
];
const desde = (p: Periodo): string | null => {
  if (p === "tudo") return null;
  const d = new Date();
  if (p === "hoje") d.setHours(0, 0, 0, 0); else d.setDate(d.getDate() - (p === "7d" ? 7 : 30));
  return d.toISOString();
};
const POR_PAGINA = 50;

type LinhaAcesso = { id: string; created_at: string; cpf: string; evento: string; expedicao_id: string | null; expedicao_nome: string | null; nome: string | null };
type PaginaAcessos = { total: number; pessoas: number; acessos: number; contagem: Record<string, number>; linhas: LinhaAcesso[] };
type LinhaPessoa = { cpf: string; nome: string | null; expedicao: string | null; liberado: boolean; primeiro: string | null; ultimo: string | null; logins: number; viagens: number; downloads: number; eventos: number };
type PaginaPessoas = { total: number; nunca: number; linhas: LinhaPessoa[] };

function Pilula({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={on}
      className="px-2.5 py-1 rounded-full text-[12px] font-semibold border"
      style={on ? { background: "var(--rel-soft)", color: "var(--rel-ink)", borderColor: "transparent" } : { borderColor: "var(--line)", color: "var(--ink2)" }}>
      {children}
    </button>
  );
}

function Paginacao({ pagina, total, onIr, carregando }: { pagina: number; total: number; onIr: (p: number) => void; carregando: boolean }) {
  const paginas = Math.max(1, Math.ceil(total / POR_PAGINA));
  if (paginas <= 1) return null;
  const de = pagina * POR_PAGINA + 1, ate = Math.min(total, (pagina + 1) * POR_PAGINA);
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-[12.5px]" style={{ color: "var(--ink3)" }}>
      <span>{de}–{ate} de {total}</span>
      <div className="flex items-center gap-1.5">
        <Botao disabled={carregando || pagina === 0} onClick={() => onIr(0)} title="Primeira página">«</Botao>
        <Botao disabled={carregando || pagina === 0} onClick={() => onIr(pagina - 1)}>‹ Anterior</Botao>
        <span className="px-2" style={{ color: "var(--ink)" }}>Página {pagina + 1} de {paginas}</span>
        <Botao disabled={carregando || pagina >= paginas - 1} onClick={() => onIr(pagina + 1)}>Próxima ›</Botao>
        <Botao disabled={carregando || pagina >= paginas - 1} onClick={() => onIr(paginas - 1)} title="Última página">»</Botao>
      </div>
    </div>
  );
}

function Registro({ exps }: { exps: Map<string, ExpedicaoRow> }) {
  const [visao, setVisao] = useState<"eventos" | "pessoas">("eventos");
  const [buscaTxt, setBuscaTxt] = useState("");
  const [busca, setBusca] = useState("");
  const [evento, setEvento] = useState<string | null>(null);
  const [periodo, setPeriodo] = useState<Periodo>("7d");
  const [expId, setExpId] = useState<string>("");
  const [soNunca, setSoNunca] = useState(false);
  const [pagina, setPagina] = useState(0);
  const [acessos, setAcessos] = useState<PaginaAcessos | null>(null);
  const [pessoas, setPessoas] = useState<PaginaPessoas | null>(null);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  // A busca espera a pessoa parar de digitar.
  useEffect(() => {
    const t = window.setTimeout(() => { setBusca(buscaTxt.trim()); setPagina(0); }, 350);
    return () => window.clearTimeout(t);
  }, [buscaTxt]);

  useEffect(() => {
    let vivo = true;
    setCarregando(true);
    const comum = { p_desde: desde(periodo), p_exp: expId || null, p_busca: busca || null, p_de: pagina * POR_PAGINA, p_qtd: POR_PAGINA };
    const pedido = visao === "eventos"
      ? supabase.rpc("exp_acessos_pagina", { ...comum, p_evento: evento })
      : supabase.rpc("exp_acessos_pessoas", { ...comum, p_so_nunca: soNunca });
    void pedido.then(({ data, error }) => {
      if (!vivo) return;
      setCarregando(false);
      if (error) { setErro(error.message); return; }
      setErro(null);
      if (visao === "eventos") setAcessos(data as PaginaAcessos); else setPessoas(data as PaginaPessoas);
    });
    return () => { vivo = false; };
  }, [visao, periodo, expId, busca, evento, soNunca, pagina]);

  const mudar = <T,>(set: (v: T) => void) => (v: T) => { set(v); setPagina(0); };

  // Expedições pro filtro: as com embarque mais recente primeiro.
  const opcoesExp = useMemo(() => [...exps.values()].sort((a, b) => (b.data_embarque ?? "").localeCompare(a.data_embarque ?? "")), [exps]);
  const periodoTxt = PERIODOS.find((p) => p.id === periodo)!.rotulo.toLowerCase();
  const dados = visao === "eventos" ? acessos : pessoas;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Pilula on={visao === "eventos"} onClick={() => mudar(setVisao)("eventos")}>Cada acesso</Pilula>
        <Pilula on={visao === "pessoas"} onClick={() => mudar(setVisao)("pessoas")}>Por pessoa</Pilula>
        <span className="mx-1" style={{ color: "var(--line)" }}>|</span>
        {PERIODOS.map((p) => <Pilula key={p.id} on={periodo === p.id} onClick={() => mudar(setPeriodo)(p.id)}>{p.rotulo}</Pilula>)}
        <select value={expId} onChange={(e) => mudar(setExpId)(e.target.value)} aria-label="Expedição"
          className="px-2.5 py-1 rounded-lg text-[12.5px] border" style={{ borderColor: "var(--line)", background: "var(--card)", color: "var(--ink)" }}>
          <option value="">Todas as viagens</option>
          {opcoesExp.map((e) => <option key={e.id} value={e.id}>{e.nome}{e.data_embarque ? ` · ${formatDate(e.data_embarque)}` : ""}</option>)}
        </select>
      </div>

      {acessos && visao === "eventos" && (
        <div className="flex flex-wrap gap-2">
          <Selo tom="neutro">{acessos.pessoas} pessoas · {acessos.acessos} acessos ({periodoTxt})</Selo>
          {EVENTOS.map((e) => <Selo key={e.id} tom={e.tom}>{e.rotulo}: {acessos.contagem?.[e.id] ?? 0}</Selo>)}
        </div>
      )}
      <Busca valor={buscaTxt} onMudar={setBuscaTxt} placeholder="Buscar por nome, CPF ou expedição…" />

      {visao === "eventos" ? (
        <div className="flex flex-wrap gap-1.5">
          {[{ id: null as string | null, rotulo: "Todos" }, ...EVENTOS].map((e) => (
            <Pilula key={e.id ?? "todos"} on={evento === e.id} onClick={() => mudar(setEvento)(e.id)}>{e.rotulo}</Pilula>
          ))}
        </div>
      ) : (
        <label className="flex items-center gap-2 text-[12.5px]" style={{ color: "var(--ink2)" }}>
          <input type="checkbox" checked={soNunca} onChange={(e) => mudar(setSoNunca)(e.target.checked)} />
          Só quem foi liberado e não entrou {periodo === "tudo" ? "nenhuma vez" : `nos últimos ${periodoTxt}`}{pessoas ? ` (${pessoas.nunca})` : ""}
        </label>
      )}

      {erro && <Aviso tom="erro">{erro}</Aviso>}
      {!dados && !erro ? <Carregando /> : dados && (
        <div style={{ opacity: carregando ? 0.55 : 1, transition: "opacity .12s" }} aria-busy={carregando}>
          {dados.linhas.length === 0 ? <p className="text-[13px] py-6 text-center" style={{ color: "var(--ink3)" }}>{visao === "eventos" ? "Nenhum acesso no filtro atual." : "Ninguém no filtro atual."}</p>
            : visao === "eventos" ? (
              <div className="rel-card overflow-x-auto">
                <table className="w-full text-[12.5px]">
                  <thead><tr className="text-left" style={{ color: "var(--ink3)" }}>
                    {["Data / hora", "Pessoa", "Evento", "Expedição"].map((h) => <th key={h} className="px-3 py-2 font-semibold">{h}</th>)}
                  </tr></thead>
                  <tbody>
                    {(dados as PaginaAcessos).linhas.map((a) => {
                      const ev = EVENTOS.find((e) => e.id === a.evento);
                      return (
                        <tr key={a.id} className="border-t" style={{ borderColor: "var(--line)" }}>
                          <td className="px-3 py-1.5 whitespace-nowrap">{formatDateTime(a.created_at)}</td>
                          <td className="px-3 py-1.5">
                            <div style={{ color: "var(--ink)" }}>{a.nome ?? "—"}</div>
                            <div className="text-[11px]" style={{ color: "var(--ink3)" }}>{formatarCpf(a.cpf)}</div>
                          </td>
                          <td className="px-3 py-1.5"><Selo tom={ev?.tom ?? "neutro"}>{ev?.rotulo ?? a.evento}</Selo></td>
                          <td className="px-3 py-1.5">{a.expedicao_nome ?? "—"}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="rel-card overflow-x-auto">
                <table className="w-full text-[12.5px]">
                  <thead><tr className="text-left" style={{ color: "var(--ink3)" }}>
                    {["Pessoa", "Expedição", "Último acesso", "Primeiro no período", "Entradas", "Abriu viagem", "Downloads"].map((h) => <th key={h} className="px-3 py-2 font-semibold">{h}</th>)}
                  </tr></thead>
                  <tbody>
                    {(dados as PaginaPessoas).linhas.map((l) => (
                      <tr key={l.cpf} className="border-t" style={{ borderColor: "var(--line)" }}>
                        <td className="px-3 py-1.5">
                          <div style={{ color: "var(--ink)" }}>{l.nome ?? "—"}</div>
                          <div className="text-[11px]" style={{ color: "var(--ink3)" }}>{formatarCpf(l.cpf)}{l.liberado ? "" : " · não liberado"}</div>
                        </td>
                        <td className="px-3 py-1.5">{l.expedicao ?? "—"}</td>
                        <td className="px-3 py-1.5 whitespace-nowrap">{l.ultimo ? formatDateTime(l.ultimo) : <Selo tom="aviso">Não entrou</Selo>}</td>
                        <td className="px-3 py-1.5 whitespace-nowrap">{l.primeiro ? formatDateTime(l.primeiro) : "—"}</td>
                        <td className="px-3 py-1.5">{l.logins}</td>
                        <td className="px-3 py-1.5">{l.viagens}</td>
                        <td className="px-3 py-1.5">{l.downloads}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          <div className="mt-3"><Paginacao pagina={pagina} total={dados.total} onIr={setPagina} carregando={carregando} /></div>
        </div>
      )}
    </div>
  );
}

type Estado = { cpf: string; tem_senha: boolean; senha_provisoria: string | null; atualizado_em: string };

function SenhaELink({ pax, exps, ehAdmin, onMudou }: { pax: Pax[]; exps: Map<string, ExpedicaoRow>; ehAdmin: boolean; onMudou: () => void }) {
  const { avisar } = useExp();
  const validacao = useModoValidacaoAmigo();
  const [busca, setBusca] = useState("");
  const [sel, setSel] = useState<Pax | null>(null);
  const [estado, setEstado] = useState<Estado | null | undefined>(undefined);
  const [link, setLink] = useState<LinkAmigo | null>(null);
  const [indo, setIndo] = useState<string | null>(null);
  const [confirmarReset, setConfirmarReset] = useState(false);

  const resultados = useMemo(() => {
    const q = busca.trim().toLowerCase();
    const qd = soDigitosCpf(q);
    if (q.length < 2) return [];
    return pax.filter((p) => p.expedicao_id && (p.nome_completo.toLowerCase().includes(q) || (qd.length >= 3 && soDigitosCpf(p.cpf).includes(qd))))
      .sort((a, b) => (exps.get(b.expedicao_id!)?.data_embarque ?? "").localeCompare(exps.get(a.expedicao_id!)?.data_embarque ?? ""))
      .slice(0, 30);
  }, [busca, pax, exps]);

  const lerEstado = useCallback(async (p: Pax) => {
    setEstado(undefined);
    if (!ehAdmin) { setEstado(null); return; } // exp_amigo_estado é só pra admin
    try {
      const r = await rpc<Estado[]>("exp_amigo_estado", { p_cpfs: [soDigitosCpf(p.cpf)] });
      setEstado(r?.[0] ?? null);
    } catch (e) { avisar(e instanceof Error ? e.message : "Erro", "erro"); setEstado(null); }
  }, [avisar, ehAdmin]);

  function escolher(p: Pax) { setSel(p); setLink(null); setConfirmarReset(false); void lerEstado(p); }

  const cpf = sel ? soDigitosCpf(sel.cpf) : "";
  const exp = sel?.expedicao_id ? exps.get(sel.expedicao_id) : undefined;
  const travado = validacao !== false;

  /** Gera o link mágico no servidor; `resetar` derruba a senha atual antes (só admin). */
  async function gerarLink(resetar: boolean) {
    if (!sel) return;
    setIndo(resetar ? "reset" : "link");
    try {
      const r = await pedirLinkAmigo({ passageiroId: sel.id }, { resetar });
      setLink(r);
      setConfirmarReset(false);
      avisar(resetar ? "Acesso resetado — a senha antiga já não vale. Mande o link novo." : r.reaproveitado ? "Link ainda válido reaproveitado" : "Link mágico gerado");
      if (!sel.liberado_expedamigo && r.liberado) { setSel({ ...sel, liberado_expedamigo: true }); onMudou(); }
      if (resetar) await lerEstado(sel);
    } catch (e) { avisar(e instanceof ModoValidacaoErro ? e.message : e instanceof Error ? e.message : "Não foi possível gerar o link", "erro"); }
    finally { setIndo(null); }
  }

  const copiarAviso = async (t: string, ok: string) => avisar((await copiar(t)) ? ok : "Não consegui copiar", "ok");

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
      <Cartao titulo="Escolha o passageiro">
        <Busca valor={busca} onMudar={setBusca} placeholder="Nome ou CPF…" />
        <div className="mt-3 space-y-1 max-h-[60vh] overflow-y-auto">
          {busca.trim().length < 2 && <p className="text-[12.5px]" style={{ color: "var(--ink3)" }}>Digite ao menos 2 letras.</p>}
          {busca.trim().length >= 2 && resultados.length === 0 && <p className="text-[12.5px]" style={{ color: "var(--ink3)" }}>Ninguém encontrado.</p>}
          {resultados.map((p) => {
            const e = exps.get(p.expedicao_id!);
            return (
              <button key={p.id} type="button" onClick={() => escolher(p)} className="w-full text-left px-2.5 py-2 rounded-lg rel-linha"
                style={sel?.id === p.id ? { background: "var(--rel-soft)" } : undefined}>
                <div className="text-[13px] font-semibold" style={{ color: "var(--ink)" }}>{p.nome_completo}</div>
                <div className="text-[11.5px]" style={{ color: "var(--ink3)" }}>
                  {formatarCpf(p.cpf)} · {e?.nome ?? "—"}{e?.data_embarque ? ` · ${formatDate(e.data_embarque)}` : ""} · {p.status_reserva}
                </div>
              </button>
            );
          })}
        </div>
      </Cartao>

      {!sel ? <Cartao><p className="text-[13px] py-8 text-center" style={{ color: "var(--ink3)" }}>Escolha um passageiro à esquerda.</p></Cartao> : (
        <div className="space-y-4">
          <Cartao titulo={sel.nome_completo}>
            <div className="text-[12.5px] space-y-1" style={{ color: "var(--ink2)" }}>
              <div>CPF (login): <strong>{formatarCpf(sel.cpf)}</strong></div>
              <div>Viagem: {exp?.nome ?? "—"} · {sel.status_reserva}</div>
              <div>Portal nesta viagem: {sel.liberado_expedamigo ? <Selo tom="ok">Liberado</Selo> : <Selo tom="aviso">Não liberado</Selo>}</div>
            </div>
          </Cartao>

          <Cartao titulo="Senha do portal (vale pra todas as viagens da pessoa)">
            {cpf.length !== 11 ? <Aviso>Passageiro sem CPF válido — o login do portal é o CPF.</Aviso>
              : !ehAdmin ? <p className="text-[12.5px]" style={{ color: "var(--ink3)" }}>A situação da senha e o reset são só pra admin das Expedições.</p>
              : estado === undefined ? <Carregando />
              : (
                <div className="space-y-3 text-[13px]">
                  {estado?.tem_senha ? <p style={{ color: "var(--ink2)" }}>A pessoa <strong>já criou a própria senha</strong> (não dá pra ver). Esqueceu? <strong>Resetar o acesso</strong>: a senha atual cai na hora e vai um link novo pra ela criar outra.</p>
                    : estado?.senha_provisoria ? (
                      <div className="space-y-2">
                        <p style={{ color: "var(--ink2)" }}>Ainda tem uma <strong>senha provisória antiga</strong> (do tempo da senha aleatória):</p>
                        <div className="flex flex-wrap items-center gap-2">
                          <code className="px-2.5 py-1.5 rounded-md text-[14px] font-bold" style={{ background: "var(--card2)", color: "var(--ink)" }}>{estado.senha_provisoria}</code>
                          <Botao onClick={() => copiarAviso(`Login: ${cpf}\nSenha: ${estado.senha_provisoria}`, "Login e senha copiados")}>Copiar login e senha</Botao>
                        </div>
                      </div>
                    ) : <p style={{ color: "var(--ink2)" }}>Ainda <strong>sem senha</strong> — mande o link mágico abaixo e a pessoa cria a dela.</p>}
                  {(estado?.tem_senha || estado?.senha_provisoria) && (!confirmarReset
                    ? <Botao disabled={travado} title={travado ? "Modo validação: reset só pelo sistema antigo" : undefined} onClick={() => setConfirmarReset(true)}>Resetar acesso (link novo)</Botao>
                    : (
                      <div className="rounded-lg p-3 space-y-2" style={{ background: "var(--warn-bg)", color: "var(--warn-ink)" }}>
                        <p>A senha atual deixa de valer <strong>agora</strong> e a pessoa só volta a entrar criando outra pelo link novo. Confirma?</p>
                        <div className="flex gap-2">
                          <Botao onClick={() => setConfirmarReset(false)}>Cancelar</Botao>
                          <Botao variante="primario" disabled={indo === "reset"} onClick={() => void gerarLink(true)}>{indo === "reset" ? "Resetando…" : "Resetar"}</Botao>
                        </div>
                      </div>
                    ))}
                </div>
              )}
          </Cartao>

          <Cartao titulo="Link mágico + mensagem de boas-vindas">
            <div className="space-y-3 text-[13px]">
              <AvisoModoValidacao />
              <p style={{ color: "var(--ink2)" }}>
                Gera o link de acesso (vale 30 dias; se já houver um válido, reaproveita) e <strong>libera o portal desta viagem</strong>.
                A pessoa abre o link e cria a própria senha. O botão WhatsApp já abre a conversa com a mensagem pronta.
              </p>
              {!link ? (
                <div className="flex flex-wrap items-center gap-2">
                  <Botao variante="primario" disabled={indo === "link" || travado} onClick={() => void gerarLink(false)}>{indo === "link" ? "Gerando…" : "Gerar link de acesso"}</Botao>
                  <BotaoWhatsAppAcesso key={sel.id} passageiroId={sel.id} nome={sel.nome_completo} telefone={sel.telefone} viagem={exp}
                    onAviso={(t, tom) => avisar(t, tom)} onGerado={(r) => { setLink(r); if (!sel.liberado_expedamigo) { setSel({ ...sel, liberado_expedamigo: true }); onMudou(); } }} />
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <code className="px-2.5 py-1.5 rounded-md text-[13px] break-all" style={{ background: "var(--card2)", color: "var(--ink)" }}>{link.link}</code>
                  </div>
                  <p className="text-[11.5px]" style={{ color: "var(--ink3)" }}>Vale até {formatDateTime(link.expira_em)}.{link.resetado ? " A senha antiga já foi derrubada." : ""}</p>
                  <textarea className="rel-input text-[12.5px]" rows={12} readOnly value={montarMensagem(sel.nome_completo, exp, link.link)} />
                  <BotaoWhatsAppAcesso key={`${sel.id}-${link.codigo}`} passageiroId={sel.id} nome={sel.nome_completo} telefone={sel.telefone} viagem={exp}
                    linkExistente={link.link} onAviso={(t, tom) => avisar(t, tom)} />
                  {sel.telefone && <span className="text-[12px]" style={{ color: "var(--ink3)" }}>Telefone no cadastro: {sel.telefone}</span>}
                </>
              )}
            </div>
          </Cartao>
        </div>
      )}
    </div>
  );
}
