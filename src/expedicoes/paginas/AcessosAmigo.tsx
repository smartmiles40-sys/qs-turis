// src/expedicoes/paginas/AcessosAmigo.tsx
// "Acessos ao ExpedAmigo" (app antigo: app/(app)/acessos-expedamigo + as ações de
// senha por CPF e o link de 1º acesso /a/<codigo> do onboarding diário).
// Aba 1 — registro de acessos (só leitura, como no antigo, sem o corte de 1000 nos nomes).
// Aba 2 — LINK MÁGICO (05/11, porte do f6326c6 do antigo): o 1º acesso e o reset são
// por link /a/<codigo> — a pessoa abre e cria a própria senha. A senha provisória
// aleatória foi aposentada (só aparece se ainda existir uma antiga). O código é gravado
// pelo SERVIDOR (api/_expAcesso.js); com o espelho ligado (modo validação) gerar fica
// desligado. Botão WhatsApp = expedamigo/BotaoWhatsAppAcesso.tsx (porte do e3816fa).
// Aba 3 — masters do portal (0319), antes lista fixa no código do antigo.
// acesso_senhas/acesso_links não têm policy: leitura pela exp_amigo_estado (0164).
// O link aponta pro app ANTIGO (os portais ficaram lá) — ver PORTAL_ANTIGO_URL.
import { useCallback, useEffect, useMemo, useState } from "react";
import { Botao, Vazio, Aviso } from "@/rel/ui";
import { useExp } from "../contexto";
import { Abas, Busca, Carregando, Cartao, Selo, type Tom } from "../ui";
import { lerTudo, listarExpedicoes } from "../lib/banco";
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
  const [acessos, setAcessos] = useState<ExpedamigoAcessoRow[] | null>(null);
  const [pax, setPax] = useState<Pax[]>([]);
  const [exps, setExps] = useState<Map<string, ExpedicaoRow>>(new Map());
  const [erro, setErro] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    try {
      const [ac, ps, ex] = await Promise.all([
        // 09/12: TUDO (antes só os 1000 últimos — contagens e busca ficavam cortadas). Pagina por id e ordena aqui.
        lerTudo<ExpedamigoAcessoRow>("expedamigo_acessos").then((d) => ({ data: d.sort((x, y) => y.created_at.localeCompare(x.created_at)), error: null as null | { message: string } })),
        lerTudo<Pax>("passageiros", (q) => q.not("cpf", "is", null), "id,cpf,nome_completo,expedicao_id,telefone,liberado_expedamigo,status_reserva,created_at"),
        listarExpedicoes(),
      ]);
      if (ac.error) throw new Error(ac.error.message);
      setAcessos((ac.data ?? []) as ExpedamigoAcessoRow[]);
      setPax(ps);
      setExps(new Map(ex.map((e) => [e.id, e])));
      setErro(null);
    } catch (e) { setErro(e instanceof Error ? e.message : "Erro ao carregar"); }
  }, []);
  useEffect(() => { void carregar(); }, [carregar]);

  if (erro) return <Aviso tom="erro">{erro}</Aviso>;
  if (!acessos) return <Carregando />;

  return (
    <div className="space-y-4">
      <header>
        <h1 className="text-[20px] font-bold" style={{ color: "var(--ink)" }}>Acessos ao Portal do Viajante</h1>
        <p className="text-[13px] mt-0.5" style={{ color: "var(--ink3)" }}>
          Registro de quem criou o acesso (1º acesso pelo link), entrou no portal, abriu uma viagem e baixou arquivos. Só CPF, evento e data/hora (sem IP/dispositivo).
        </p>
      </header>
      <Abas abas={[{ id: "registro", rotulo: "Registro de acessos" }, { id: "senha", rotulo: "Link de acesso (link mágico)" }, { id: "masters", rotulo: "Masters do portal" }]} ativa={aba} onTrocar={setAba} />
      {aba === "registro" ? <Registro acessos={acessos} pax={pax} exps={exps} />
        : ehAdmin === null ? <Carregando />
        : aba === "masters" ? <MastersPortal podeEditar={ehAdmin} />
        : ehAdmin || podeDecidirInscricao ? <SenhaELink pax={pax} exps={exps} ehAdmin={ehAdmin} onMudou={carregar} />
        : <Aviso>Só admin das Expedições, Operações e Relacionamento geram o link de acesso do ExpedAmigo.</Aviso>}
    </div>
  );
}

// 09/12 (Bruno: "preciso do log de acesso ao portal do viajante"): histórico inteiro,
// período, expedição e a visão POR PESSOA (último acesso, logins, quem foi liberado e nunca entrou).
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
const MOSTRAR = 300;

function Pilula({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={on}
      className="px-2.5 py-1 rounded-full text-[12px] font-semibold border"
      style={on ? { background: "var(--rel-soft)", color: "var(--rel-ink)", borderColor: "transparent" } : { borderColor: "var(--line)", color: "var(--ink2)" }}>
      {children}
    </button>
  );
}

type LinhaPessoa = {
  cpf: string; nome: string; expedicao: string; liberado: boolean;
  primeiro: string | null; ultimo: string | null; logins: number; viagens: number; downloads: number; eventos: number;
};

function Registro({ acessos, pax, exps }: { acessos: ExpedamigoAcessoRow[]; pax: Pax[]; exps: Map<string, ExpedicaoRow> }) {
  const [visao, setVisao] = useState<"eventos" | "pessoas">("eventos");
  const [busca, setBusca] = useState("");
  const [evento, setEvento] = useState<string | null>(null);
  const [periodo, setPeriodo] = useState<Periodo>("7d");
  const [expId, setExpId] = useState<string>("");
  const [soNunca, setSoNunca] = useState(false);
  const [limite, setLimite] = useState(MOSTRAR);

  const nomePorCpf = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of [...pax].sort((a, b) => a.created_at.localeCompare(b.created_at))) {
      const c = soDigitosCpf(p.cpf);
      if (c && !m.has(c)) m.set(c, p.nome_completo);
    }
    return m;
  }, [pax]);

  // Expedições que aparecem no registro ou têm viajante liberado (pro filtro).
  const expsDoFiltro = useMemo(() => {
    const ids = new Set<string>();
    for (const a of acessos) if (a.expedicao_id) ids.add(a.expedicao_id);
    for (const p of pax) if (p.liberado_expedamigo && p.expedicao_id) ids.add(p.expedicao_id);
    return [...ids].map((id) => exps.get(id)).filter((e): e is ExpedicaoRow => !!e)
      .sort((a, b) => (b.data_embarque ?? "").localeCompare(a.data_embarque ?? ""));
  }, [acessos, pax, exps]);

  // CPFs da expedição escolhida (o login não tem expedição: filtra pela pessoa).
  const cpfsDaExp = useMemo(() => {
    if (!expId) return null;
    return new Set(pax.filter((p) => p.expedicao_id === expId).map((p) => soDigitosCpf(p.cpf)).filter(Boolean) as string[]);
  }, [expId, pax]);

  const noPeriodo = useMemo(() => {
    const d = desde(periodo);
    return acessos.filter((a) => (!d || a.created_at >= d)
      && (!expId || a.expedicao_id === expId || (!a.expedicao_id && cpfsDaExp?.has(soDigitosCpf(a.cpf)))));
  }, [acessos, periodo, expId, cpfsDaExp]);

  const contagem = useMemo(() => {
    const c: Record<string, number> = {};
    for (const a of noPeriodo) c[a.evento] = (c[a.evento] ?? 0) + 1;
    return c;
  }, [noPeriodo]);
  const pessoasNoPeriodo = useMemo(() => new Set(noPeriodo.map((a) => soDigitosCpf(a.cpf))).size, [noPeriodo]);

  const q = busca.trim().toLowerCase();
  const linhas = useMemo(() => noPeriodo.filter((a) => {
    if (evento && a.evento !== evento) return false;
    if (!q) return true;
    const nome = nomePorCpf.get(soDigitosCpf(a.cpf)) ?? "";
    const exp = a.expedicao_id ? exps.get(a.expedicao_id)?.nome ?? "" : "";
    return `${nome} ${a.cpf} ${formatarCpf(a.cpf)} ${exp}`.toLowerCase().includes(q);
  }), [noPeriodo, evento, q, nomePorCpf, exps]);

  // Por pessoa: todo viajante liberado (da expedição escolhida, se houver) + quem tem acesso no período.
  const pessoas = useMemo(() => {
    const m = new Map<string, LinhaPessoa>();
    const base = (cpf: string): LinhaPessoa => {
      let l = m.get(cpf);
      if (!l) {
        const p = pax.find((x) => soDigitosCpf(x.cpf) === cpf && (!expId || x.expedicao_id === expId));
        l = { cpf, nome: nomePorCpf.get(cpf) ?? "—", expedicao: p?.expedicao_id ? exps.get(p.expedicao_id)?.nome ?? "—" : "—", liberado: !!p?.liberado_expedamigo,
          primeiro: null, ultimo: null, logins: 0, viagens: 0, downloads: 0, eventos: 0 };
        m.set(cpf, l);
      }
      return l;
    };
    for (const p of pax) {
      if (!p.liberado_expedamigo || (expId && p.expedicao_id !== expId)) continue;
      const c = soDigitosCpf(p.cpf); if (c) base(c).liberado = true;
    }
    for (const a of noPeriodo) {
      const c = soDigitosCpf(a.cpf); if (!c) continue;
      const l = base(c);
      l.eventos++;
      if (!l.ultimo || a.created_at > l.ultimo) l.ultimo = a.created_at;
      if (!l.primeiro || a.created_at < l.primeiro) l.primeiro = a.created_at;
      if (a.evento === "login" || a.evento === "primeiro_acesso") l.logins++;
      else if (a.evento === "viagem_aberta") l.viagens++;
      else if (a.evento === "download_pdf" || a.evento === "download_voucher") l.downloads++;
    }
    return [...m.values()]
      .filter((l) => (!soNunca || l.eventos === 0) && (!q || `${l.nome} ${l.cpf} ${formatarCpf(l.cpf)} ${l.expedicao}`.toLowerCase().includes(q)))
      .sort((a, b) => (b.ultimo ?? "").localeCompare(a.ultimo ?? "") || a.nome.localeCompare(b.nome));
  }, [pax, noPeriodo, expId, soNunca, q, nomePorCpf, exps]);
  const nuncaEntrou = useMemo(() => pessoas.filter((l) => l.liberado && l.eventos === 0).length, [pessoas]);

  if (acessos.length === 0) return <Vazio titulo="Nenhum acesso registrado ainda" />;
  const periodoTxt = PERIODOS.find((p) => p.id === periodo)!.rotulo.toLowerCase();

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Pilula on={visao === "eventos"} onClick={() => setVisao("eventos")}>Cada acesso</Pilula>
        <Pilula on={visao === "pessoas"} onClick={() => setVisao("pessoas")}>Por pessoa</Pilula>
        <span className="mx-1" style={{ color: "var(--line)" }}>|</span>
        {PERIODOS.map((p) => <Pilula key={p.id} on={periodo === p.id} onClick={() => { setPeriodo(p.id); setLimite(MOSTRAR); }}>{p.rotulo}</Pilula>)}
        <select value={expId} onChange={(e) => { setExpId(e.target.value); setLimite(MOSTRAR); }} aria-label="Expedição"
          className="px-2.5 py-1 rounded-lg text-[12.5px] border" style={{ borderColor: "var(--line)", background: "var(--card)", color: "var(--ink)" }}>
          <option value="">Todas as viagens</option>
          {expsDoFiltro.map((e) => <option key={e.id} value={e.id}>{e.nome}{e.data_embarque ? ` · ${formatDate(e.data_embarque)}` : ""}</option>)}
        </select>
      </div>

      <div className="flex flex-wrap gap-2">
        <Selo tom="neutro">{pessoasNoPeriodo} pessoas · {noPeriodo.length} acessos ({periodoTxt})</Selo>
        {EVENTOS.map((e) => <Selo key={e.id} tom={e.tom}>{e.rotulo}: {contagem[e.id] ?? 0}</Selo>)}
      </div>
      <Busca valor={busca} onMudar={(v) => { setBusca(v); setLimite(MOSTRAR); }} placeholder="Buscar por nome, CPF ou expedição…" />

      {visao === "eventos" ? (
        <>
          <div className="flex flex-wrap gap-1.5">
            {[{ id: null as string | null, rotulo: "Todos" }, ...EVENTOS].map((e) => (
              <Pilula key={e.id ?? "todos"} on={evento === e.id} onClick={() => setEvento(e.id)}>{e.rotulo}</Pilula>
            ))}
          </div>
          {linhas.length === 0 ? <p className="text-[13px] py-6 text-center" style={{ color: "var(--ink3)" }}>Nenhum acesso no filtro atual.</p> : (
            <div className="rel-card overflow-x-auto">
              <table className="w-full text-[12.5px]">
                <thead><tr className="text-left" style={{ color: "var(--ink3)" }}>
                  {["Data / hora", "Pessoa", "Evento", "Expedição"].map((h) => <th key={h} className="px-3 py-2 font-semibold">{h}</th>)}
                </tr></thead>
                <tbody>
                  {linhas.slice(0, limite).map((a) => {
                    const ev = EVENTOS.find((e) => e.id === a.evento);
                    return (
                      <tr key={a.id} className="border-t" style={{ borderColor: "var(--line)" }}>
                        <td className="px-3 py-1.5 whitespace-nowrap">{formatDateTime(a.created_at)}</td>
                        <td className="px-3 py-1.5">
                          <div style={{ color: "var(--ink)" }}>{nomePorCpf.get(soDigitosCpf(a.cpf)) ?? "—"}</div>
                          <div className="text-[11px]" style={{ color: "var(--ink3)" }}>{formatarCpf(a.cpf)}</div>
                        </td>
                        <td className="px-3 py-1.5"><Selo tom={ev?.tom ?? "neutro"}>{ev?.rotulo ?? a.evento}</Selo></td>
                        <td className="px-3 py-1.5">{a.expedicao_id ? exps.get(a.expedicao_id)?.nome ?? "—" : "—"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {linhas.length > limite && <div className="text-center"><Botao variante="secundario" onClick={() => setLimite((l) => l + MOSTRAR)}>Mostrar mais ({linhas.length - limite} restantes)</Botao></div>}
        </>
      ) : (
        <>
          <label className="flex items-center gap-2 text-[12.5px]" style={{ color: "var(--ink2)" }}>
            <input type="checkbox" checked={soNunca} onChange={(e) => setSoNunca(e.target.checked)} />
            Só quem foi liberado e não entrou {periodo === "tudo" ? "nenhuma vez" : `nos últimos ${periodoTxt}`} ({nuncaEntrou})
          </label>
          {pessoas.length === 0 ? <p className="text-[13px] py-6 text-center" style={{ color: "var(--ink3)" }}>Ninguém no filtro atual.</p> : (
            <div className="rel-card overflow-x-auto">
              <table className="w-full text-[12.5px]">
                <thead><tr className="text-left" style={{ color: "var(--ink3)" }}>
                  {["Pessoa", "Expedição", "Último acesso", "Primeiro no período", "Entradas", "Abriu viagem", "Downloads"].map((h) => <th key={h} className="px-3 py-2 font-semibold">{h}</th>)}
                </tr></thead>
                <tbody>
                  {pessoas.slice(0, limite).map((l) => (
                    <tr key={l.cpf} className="border-t" style={{ borderColor: "var(--line)" }}>
                      <td className="px-3 py-1.5">
                        <div style={{ color: "var(--ink)" }}>{l.nome}</div>
                        <div className="text-[11px]" style={{ color: "var(--ink3)" }}>{formatarCpf(l.cpf)}{l.liberado ? "" : " · não liberado"}</div>
                      </td>
                      <td className="px-3 py-1.5">{l.expedicao}</td>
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
          {pessoas.length > limite && <div className="text-center"><Botao variante="secundario" onClick={() => setLimite((l) => l + MOSTRAR)}>Mostrar mais ({pessoas.length - limite} restantes)</Botao></div>}
        </>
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
