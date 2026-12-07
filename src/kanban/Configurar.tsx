// src/kanban/Configurar.tsx
// -----------------------------------------------------------------------------
// "Configurar Kanban" (só admin). Igual às configurações de funil do Bitrix:
//   1. a importação do Bitrix (status + "Sincronizar agora");
//   2. por funil, quais setores enxergam o funil; e (0503) se está descontinuado,
//      o grupo (ex.: 'expedicoes') e quais setores mexem nas colunas;
//   3. os CAMPOS: criar campo do QS, editar, reordenar, desativar e trazer campo
//      do Bitrix (UF_CRM_*) pra ficha.
// Grava direto no banco (kb_funis / kb_campos) — a RLS só deixa admin.
// -----------------------------------------------------------------------------
import { useCallback, useEffect, useMemo, useState } from "react";
import { Btn } from "@/components/ui";
import {
  atualizarCampo, camposDoBitrix, criarCampo, listarCampos, salvarConfigDoFunil, salvarSetoresDoFunil, sincronizarAgora, statusDaSync,
  type CampoNovo,
} from "./api";
import { chaveDoRotulo, formatarDataHora, ordenarCampos } from "./logica";
import { TIPOS_DE_CAMPO, type CampoBitrixDisponivel, type KbCampo, type KbFunil, type SetorKb, type TipoCampo } from "./tipos";

const SETORES: { id: SetorKb; nome: string }[] = [
  { id: "comercial", nome: "Comercial" }, { id: "relacionamento", nome: "Relacionamento" }, { id: "operacional", nome: "Operações" },
  { id: "financeiro", nome: "Financeiro" }, { id: "marketing", nome: "Marketing" },
];
const NOME_TIPO = Object.fromEntries(TIPOS_DE_CAMPO.map((t) => [t.id, t.rotulo])) as Record<TipoCampo, string>;
const NOME_ORIGEM = { qs: "QS", bitrix: "Bitrix", sistema: "Sistema" } as const;
const erroTxt = (e: unknown) => (e instanceof Error ? e.message : "Não deu certo. Tente de novo.");

export default function Configurar({ funis, funilInicial, onVoltar, onMudou }: {
  funis: KbFunil[];
  funilInicial: string | null;
  onVoltar: () => void;
  /** Algo mudou (setores/campos): o quadro relê quando voltar. */
  onMudou: () => void;
}) {
  const [funilId, setFunilId] = useState(funilInicial ?? funis[0]?.id ?? "");
  const funil = funis.find((f) => f.id === funilId) ?? null;

  return (
    <div className="kb-cfg">
      <div className="kb-cfg__wrap">
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <Btn variant="ghost" onClick={onVoltar}>← Voltar ao quadro</Btn>
          <h1 style={{ margin: 0, fontSize: 20, fontWeight: 700 }}>Configurar Kanban</h1>
        </div>
        <StatusImportacao />
        {funis.length > 0 ? (
          <>
            <section className="kb-cfg__sec">
              <h2>Funil</h2>
              <p className="kb-dica">Escolha o funil pra configurar quem vê e quais campos aparecem.</p>
              <select className="kb-sel kb-sel--funil" value={funilId} onChange={(e) => setFunilId(e.target.value)} aria-label="Funil">
                {funis.map((f) => <option key={f.id} value={f.id}>{f.nome}{f.descontinuado ? " (descontinuado)" : ""}</option>)}
              </select>
            </section>
            {funil && <SetoresDoFunil key={funil.id} funil={funil} onMudou={onMudou} />}
            {funil && <AjustesDoFunil key={`a-${funil.id}`} funil={funil} onMudou={onMudou} />}
            {funil && <CamposDoFunil key={`c-${funil.id}`} funil={funil} onMudou={onMudou} />}
          </>
        ) : (
          <section className="kb-cfg__sec">
            <h2>Nenhum funil ainda</h2>
            <p className="kb-dica">Os funis vêm do Bitrix. Confira se a migration 0498 está aplicada e use “Sincronizar agora” acima.</p>
          </section>
        )}
      </div>
    </div>
  );
}

// ── 1. Importação do Bitrix ──────────────────────────────────────────────────
function StatusImportacao() {
  const [status, setStatus] = useState<Record<string, unknown> | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [rodando, setRodando] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const ler = useCallback(async () => {
    try { setStatus(await statusDaSync()); setErro(null); } catch (e) { setErro(erroTxt(e)); }
  }, []);
  useEffect(() => { void ler(); }, [ler]);

  async function sincronizar() {
    setRodando(true); setMsg(null);
    try { await sincronizarAgora(); setMsg("Sincronização pedida. Pode levar alguns minutos."); await ler(); }
    catch (e) { setMsg(erroTxt(e)); }
    finally { setRodando(false); }
  }

  // O formato exato vem do servidor; mostra cada informação como "nome: valor".
  const linhas = status ? achatar(status).filter(([k]) => k !== "ok") : [];
  return (
    <section className="kb-cfg__sec">
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <div style={{ flex: 1 }}>
          <h2>Importação do Bitrix</h2>
          <p className="kb-dica" style={{ margin: 0 }}>O QS traz funis, colunas e negócios do Bitrix sozinho (cron). Aqui dá pra forçar agora.</p>
        </div>
        <Btn onClick={() => void ler()}>Atualizar</Btn>
        <Btn variant="primary" onClick={() => void sincronizar()} disabled={rodando}>{rodando ? "Pedindo…" : "Sincronizar agora"}</Btn>
      </div>
      {msg && <p style={{ fontSize: 13, marginTop: 10 }}>{msg}</p>}
      {erro && <p className="kb-erro-txt" style={{ marginTop: 10 }}>{erro}</p>}
      {linhas.length > 0 && (
        <dl className="kb-status" style={{ marginTop: 12 }}>
          {linhas.map(([k, v]) => <FragmentoStatus key={k} k={k} v={v} />)}
        </dl>
      )}
    </section>
  );
}
function FragmentoStatus({ k, v }: { k: string; v: string }) {
  return <><dt>{k.replace(/_/g, " ")}</dt><dd>{v}</dd></>;
}
/** {a: {b: 1}} → [["a › b", "1"]]; datas ISO viram dd/mm/aaaa hh:mm. */
function achatar(o: Record<string, unknown>, pre = ""): [string, string][] {
  const out: [string, string][] = [];
  for (const [k, v] of Object.entries(o)) {
    const nome = pre ? `${pre} › ${k}` : k;
    if (v && typeof v === "object" && !Array.isArray(v)) out.push(...achatar(v as Record<string, unknown>, nome));
    else if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}T/.test(v)) out.push([nome, formatarDataHora(v)]);
    else out.push([nome, Array.isArray(v) ? v.join(", ") : v == null ? "—" : String(v)]);
  }
  return out;
}

// ── 2. Setores que veem o funil ──────────────────────────────────────────────
function SetoresDoFunil({ funil, onMudou }: { funil: KbFunil; onMudou: () => void }) {
  const [sel, setSel] = useState<string[]>(funil.setores ?? []);
  const [salvando, setSalvando] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const mudou = [...sel].sort().join() !== [...(funil.setores ?? [])].sort().join();

  async function salvar() {
    setSalvando(true); setMsg(null);
    try { await salvarSetoresDoFunil(funil.id, sel); funil.setores = sel; setMsg("Salvo."); onMudou(); }
    catch (e) { setMsg(erroTxt(e)); }
    finally { setSalvando(false); }
  }
  return (
    <section className="kb-cfg__sec">
      <h2>Quem vê “{funil.nome}”</h2>
      <p className="kb-dica">Setores que enxergam este funil no Kanban. Administrador vê todos sempre.</p>
      <div className="kb-setores">
        {SETORES.map((s) => (
          <label key={s.id}>
            <input type="checkbox" checked={sel.includes(s.id)}
              onChange={(e) => setSel((x) => (e.target.checked ? [...x, s.id] : x.filter((y) => y !== s.id)))} />
            {s.nome}
          </label>
        ))}
        <Btn size="sm" variant="primary" onClick={() => void salvar()} disabled={!mudou || salvando}>{salvando ? "Salvando…" : "Salvar setores"}</Btn>
        {msg && <span style={{ fontSize: 12, color: "var(--muted)" }}>{msg}</span>}
      </div>
    </section>
  );
}

// ── 2b. Descontinuado, grupo e quem mexe nas colunas (0503) ─────────────────
function AjustesDoFunil({ funil, onMudou }: { funil: KbFunil; onMudou: () => void }) {
  const [descontinuado, setDescontinuado] = useState(!!funil.descontinuado);
  const [grupo, setGrupo] = useState(funil.grupo ?? "");
  const [estrutura, setEstrutura] = useState<string[]>(funil.estrutura_setores ?? []);
  const [salvando, setSalvando] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const grupoLimpo = grupo.trim().toLowerCase();
  const mudou = descontinuado !== !!funil.descontinuado || grupoLimpo !== (funil.grupo ?? "")
    || [...estrutura].sort().join() !== [...(funil.estrutura_setores ?? [])].sort().join();

  async function salvar() {
    if (grupoLimpo && !/^[a-z0-9_]{2,40}$/.test(grupoLimpo)) { setMsg("Grupo: só letras minúsculas, números e _ (ex.: expedicoes)."); return; }
    setSalvando(true); setMsg(null);
    const patch = { descontinuado, grupo: grupoLimpo || null, estrutura_setores: estrutura };
    try { await salvarConfigDoFunil(funil.id, patch); Object.assign(funil, patch); setMsg("Salvo."); onMudou(); }
    catch (e) { setMsg(erroTxt(e)); }
    finally { setSalvando(false); }
  }
  return (
    <section className="kb-cfg__sec">
      <h2>Ajustes de “{funil.nome}”</h2>
      <p className="kb-dica">Descontinuado some do QS pra todo mundo (aqui continua aparecendo); no Bitrix nada muda e os negócios ficam guardados.</p>
      <div className="kb-setores" style={{ marginBottom: 12 }}>
        <label>
          <input type="checkbox" role="switch" checked={descontinuado} onChange={(e) => setDescontinuado(e.target.checked)} />
          <strong>Descontinuado</strong>
        </label>
        <label>Grupo
          <input className="kb-in" style={{ width: 160 }} value={grupo} placeholder="ex.: expedicoes" onChange={(e) => setGrupo(e.target.value)} />
        </label>
      </div>
      <p className="kb-dica">Setores que podem criar, renomear, mudar a cor, mover e apagar colunas deste funil (no Bitrix também) — e criar funis novos do mesmo grupo.</p>
      <div className="kb-setores">
        {SETORES.map((s) => (
          <label key={s.id}>
            <input type="checkbox" checked={estrutura.includes(s.id)}
              onChange={(e) => setEstrutura((x) => (e.target.checked ? [...x, s.id] : x.filter((y) => y !== s.id)))} />
            {s.nome}
          </label>
        ))}
        <Btn size="sm" variant="primary" onClick={() => void salvar()} disabled={!mudou || salvando}>{salvando ? "Salvando…" : "Salvar ajustes"}</Btn>
        {msg && <span style={{ fontSize: 12, color: "var(--muted)" }}>{msg}</span>}
      </div>
    </section>
  );
}

// ── 3. Campos ────────────────────────────────────────────────────────────────
function CamposDoFunil({ funil, onMudou }: { funil: KbFunil; onMudou: () => void }) {
  const [todos, setTodos] = useState<KbCampo[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [editando, setEditando] = useState<KbCampo | "novo" | null>(null);
  const [trazendo, setTrazendo] = useState(false);
  const [ocupado, setOcupado] = useState(false);

  const ler = useCallback(async () => {
    try { setTodos(await listarCampos(null)); setErro(null); } catch (e) { setErro(erroTxt(e)); setTodos([]); }
  }, []);
  useEffect(() => { void ler(); }, [ler]);

  // Os campos que valem neste funil: os globais + os do funil (ativos e desativados).
  const lista = useMemo(() => ordenarCampos((todos ?? []).filter((c) => c.funil_id === null || c.funil_id === funil.id)), [todos, funil.id]);
  const proximaOrdem = lista.reduce((m, c) => Math.max(m, c.ordem), 0) + 1;

  async function mudar(c: KbCampo, patch: Partial<CampoNovo>) {
    setOcupado(true);
    try { await atualizarCampo(c.id, patch); await ler(); onMudou(); }
    catch (e) { setErro(erroTxt(e)); }
    finally { setOcupado(false); }
  }

  /** Sobe/desce: refaz a numeração 1, 2, 3… e grava só o que mudou. */
  async function reordenar(i: number, dir: -1 | 1) {
    const j = i + dir;
    if (j < 0 || j >= lista.length) return;
    const nova = [...lista];
    [nova[i], nova[j]] = [nova[j], nova[i]];
    setOcupado(true);
    try {
      await Promise.all(nova.map((c, k) => (c.ordem !== k + 1 ? atualizarCampo(c.id, { ordem: k + 1 }) : null)));
      await ler(); onMudou();
    } catch (e) { setErro(erroTxt(e)); }
    finally { setOcupado(false); }
  }

  return (
    <section className="kb-cfg__sec">
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 4 }}>
        <h2 style={{ flex: 1 }}>Campos de “{funil.nome}”</h2>
        <Btn onClick={() => setTrazendo(true)}>Trazer campo do Bitrix</Btn>
        <Btn variant="primary" onClick={() => setEditando("novo")}>+ Criar campo</Btn>
      </div>
      <p className="kb-dica">“No cartão” aparece no quadro; “Na ficha” aparece ao abrir o negócio. Campo marcado “Todos os funis” muda em todos.</p>
      {erro && <p className="kb-erro-txt">{erro}</p>}
      {todos === null ? <p style={{ fontSize: 13, color: "var(--muted)" }}>Carregando…</p> : (
        <div style={{ overflowX: "auto" }}>
          <table className="kb-tab">
            <thead>
              <tr><th>Ordem</th><th>Campo</th><th>Tipo</th><th>Grupo</th><th>No cartão</th><th>Na ficha</th><th>Obrigatório</th><th>Vale em</th><th></th></tr>
            </thead>
            <tbody>
              {lista.map((c, i) => (
                <tr key={c.id} className={c.ativo ? undefined : "kb-tab--off"}>
                  <td>
                    <div className="kb-tab__ord">
                      <button type="button" disabled={i === 0 || ocupado} onClick={() => void reordenar(i, -1)} aria-label={`Subir ${c.rotulo}`}>↑</button>
                      <button type="button" disabled={i === lista.length - 1 || ocupado} onClick={() => void reordenar(i, 1)} aria-label={`Descer ${c.rotulo}`}>↓</button>
                    </div>
                  </td>
                  <td><strong>{c.rotulo}</strong> <span className="kb-tag">{NOME_ORIGEM[c.origem]}</span>{!c.ativo && <> <span className="kb-tag">desativado</span></>}</td>
                  <td>{NOME_TIPO[c.tipo] ?? c.tipo}</td>
                  <td>{c.grupo}</td>
                  <td><input type="checkbox" checked={c.no_cartao} disabled={ocupado} onChange={(e) => void mudar(c, { no_cartao: e.target.checked })} aria-label={`${c.rotulo} no cartão`} /></td>
                  <td><input type="checkbox" checked={c.na_ficha} disabled={ocupado} onChange={(e) => void mudar(c, { na_ficha: e.target.checked })} aria-label={`${c.rotulo} na ficha`} /></td>
                  <td><input type="checkbox" checked={c.obrigatorio} disabled={ocupado || c.origem === "sistema"} onChange={(e) => void mudar(c, { obrigatorio: e.target.checked })} aria-label={`${c.rotulo} obrigatório`} /></td>
                  <td>{c.funil_id ? "Este funil" : <span className="kb-tag">Todos os funis</span>}</td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    <Btn size="sm" variant="ghost" onClick={() => setEditando(c)}>Editar</Btn>
                    <Btn size="sm" variant="ghost" disabled={ocupado} onClick={() => void mudar(c, { ativo: !c.ativo })}>{c.ativo ? "Desativar" : "Reativar"}</Btn>
                  </td>
                </tr>
              ))}
              {!lista.length && <tr><td colSpan={9} style={{ color: "var(--muted)" }}>Nenhum campo ainda.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      {editando && (
        <FormCampo funil={funil} campo={editando === "novo" ? null : editando} chavesUsadas={new Set((todos ?? []).filter((c) => c.funil_id === null || c.funil_id === funil.id).map((c) => c.chave))}
          proximaOrdem={proximaOrdem} onFechar={() => setEditando(null)} onSalvo={async () => { setEditando(null); await ler(); onMudou(); }} />
      )}
      {trazendo && (
        <TrazerDoBitrix funil={funil} jaTem={new Set(lista.map((c) => c.chave))} proximaOrdem={proximaOrdem}
          onFechar={() => setTrazendo(false)} onSalvo={async () => { setTrazendo(false); await ler(); onMudou(); }} />
      )}
    </section>
  );
}

/** Criar (campo do QS) ou editar qualquer campo. Tipo de campo do Bitrix/sistema não muda aqui. */
function FormCampo({ funil, campo, chavesUsadas, proximaOrdem, onFechar, onSalvo }: {
  funil: KbFunil; campo: KbCampo | null; chavesUsadas: Set<string>; proximaOrdem: number; onFechar: () => void; onSalvo: () => Promise<void>;
}) {
  const [rotulo, setRotulo] = useState(campo?.rotulo ?? "");
  const [tipo, setTipo] = useState<TipoCampo>(campo?.tipo ?? "texto");
  const [opcoesTxt, setOpcoesTxt] = useState((campo?.opcoes ?? []).map((o) => o.rotulo).join("\n"));
  const [grupo, setGrupo] = useState(campo?.grupo ?? "QS");
  const [obrigatorio, setObrigatorio] = useState(campo?.obrigatorio ?? false);
  const [noCartao, setNoCartao] = useState(campo?.no_cartao ?? false);
  const [naFicha, setNaFicha] = useState(campo?.na_ficha ?? true);
  const [todosFunis, setTodosFunis] = useState(campo ? campo.funil_id === null : false);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const tipoTravado = !!campo && campo.origem !== "qs";
  const temOpcoes = tipo === "lista" || tipo === "multipla";

  async function salvar() {
    if (!rotulo.trim()) { setErro("Dê um nome ao campo."); return; }
    // Opções: uma por linha. No Bitrix o id é o do item; no QS mantém o id antigo quando o rótulo é o mesmo.
    const antigas = new Map((campo?.opcoes ?? []).map((o) => [o.rotulo, o.id]));
    const linhas = opcoesTxt.split("\n").map((s) => s.trim()).filter(Boolean);
    let seq = (campo?.opcoes ?? []).reduce((m, o) => Math.max(m, Number(o.id) || 0), 0);
    const opcoes = temOpcoes ? linhas.map((r) => ({ id: antigas.get(r) ?? String(++seq), rotulo: r })) : [];
    if (temOpcoes && !opcoes.length) { setErro("Escreva as opções, uma por linha."); return; }
    setSalvando(true); setErro(null);
    try {
      if (campo) {
        await atualizarCampo(campo.id, {
          rotulo: rotulo.trim(), grupo: grupo.trim() || "Geral", obrigatorio, no_cartao: noCartao, na_ficha: naFicha,
          ...(tipoTravado ? {} : { tipo }), ...(temOpcoes && campo.origem !== "sistema" ? { opcoes } : {}),
        });
      } else {
        // chave única: "qs_destino", "qs_destino_2"…
        let chave = chaveDoRotulo(rotulo); let k = 2;
        while (chavesUsadas.has(chave)) chave = `${chaveDoRotulo(rotulo)}_${k++}`;
        await criarCampo({
          funil_id: todosFunis ? null : funil.id, chave, rotulo: rotulo.trim(), tipo, opcoes, grupo: grupo.trim() || "Geral",
          ordem: proximaOrdem, no_cartao: noCartao, na_ficha: naFicha, obrigatorio, editavel: true, origem: "qs", ativo: true,
        });
      }
      await onSalvo();
    } catch (e) { setErro(erroTxt(e)); setSalvando(false); }
  }

  return (
    <div className="kb-fundo" onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div className="kb-modal" role="dialog" aria-modal="true" aria-label={campo ? "Editar campo" : "Novo campo"} style={{ width: "min(520px, 94vw)" }}>
        <h2>{campo ? `Editar “${campo.rotulo}”` : "Novo campo do QS"}</h2>
        <div className="kb-form" onKeyDown={(e) => { if (e.key === "Escape") onFechar(); }}>
          <label>Nome do campo<input className="kb-in" autoFocus value={rotulo} onChange={(e) => setRotulo(e.target.value)} /></label>
          <label>Tipo
            <select className="kb-sel" value={tipo} disabled={tipoTravado} onChange={(e) => setTipo(e.target.value as TipoCampo)}>
              {TIPOS_DE_CAMPO.map((t) => <option key={t.id} value={t.id}>{t.rotulo}</option>)}
            </select>
          </label>
          {tipoTravado && <span style={{ fontSize: 11, color: "var(--muted)" }}>O tipo de campo do {campo?.origem === "bitrix" ? "Bitrix" : "sistema"} vem de lá e não muda aqui.</span>}
          {temOpcoes && campo?.origem !== "sistema" && (
            <label>Opções (uma por linha)<textarea className="kb-ta" value={opcoesTxt} onChange={(e) => setOpcoesTxt(e.target.value)} /></label>
          )}
          <label>Grupo na ficha<input className="kb-in" value={grupo} onChange={(e) => setGrupo(e.target.value)} placeholder="Ex.: Viagem" /></label>
          <div className="kb-setores">
            <label><input type="checkbox" checked={noCartao} onChange={(e) => setNoCartao(e.target.checked)} /> No cartão</label>
            <label><input type="checkbox" checked={naFicha} onChange={(e) => setNaFicha(e.target.checked)} /> Na ficha</label>
            {campo?.origem !== "sistema" && <label><input type="checkbox" checked={obrigatorio} onChange={(e) => setObrigatorio(e.target.checked)} /> Obrigatório</label>}
            {!campo && <label><input type="checkbox" checked={todosFunis} onChange={(e) => setTodosFunis(e.target.checked)} /> Vale em todos os funis</label>}
          </div>
          {erro && <span className="kb-erro-txt">{erro}</span>}
          <div className="kb-form__acoes">
            <Btn variant="ghost" onClick={onFechar} disabled={salvando}>Cancelar</Btn>
            <Btn variant="primary" onClick={() => void salvar()} disabled={salvando}>{salvando ? "Salvando…" : "Salvar"}</Btn>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Lista os UF_CRM_* do Bitrix e cria um kb_campos (origem bitrix) pra cada escolhido. */
function TrazerDoBitrix({ funil, jaTem, proximaOrdem, onFechar, onSalvo }: {
  funil: KbFunil; jaTem: Set<string>; proximaOrdem: number; onFechar: () => void; onSalvo: () => Promise<void>;
}) {
  const [lista, setLista] = useState<CampoBitrixDisponivel[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [marcados, setMarcados] = useState<Set<string>>(new Set());
  const [filtro, setFiltro] = useState("");
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    camposDoBitrix(funil.id).then(setLista).catch((e) => { setErro(erroTxt(e)); setLista([]); });
  }, [funil.id]);

  const visiveis = (lista ?? []).filter((c) => !filtro.trim() || `${c.rotulo} ${c.chave}`.toLowerCase().includes(filtro.trim().toLowerCase()));

  async function trazer() {
    setSalvando(true); setErro(null);
    try {
      let ordem = proximaOrdem;
      for (const c of (lista ?? []).filter((x) => marcados.has(x.chave))) {
        await criarCampo({
          funil_id: funil.id, chave: c.chave, rotulo: c.rotulo || c.chave, tipo: c.tipo, opcoes: c.opcoes ?? [], grupo: "Bitrix",
          ordem: ordem++, no_cartao: false, na_ficha: true, obrigatorio: false, editavel: true, origem: "bitrix", ativo: true,
        });
      }
      await onSalvo();
    } catch (e) { setErro(erroTxt(e)); setSalvando(false); }
  }

  return (
    <div className="kb-fundo" onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <div className="kb-modal" role="dialog" aria-modal="true" aria-label="Trazer campo do Bitrix" style={{ width: "min(620px, 94vw)" }}>
        <h2>Trazer campo do Bitrix</h2>
        <p className="kb-dica" style={{ fontSize: 12, color: "var(--muted)", margin: "0 0 10px" }}>
          Escolha os campos personalizados do Bitrix (UF_CRM_…) que devem aparecer na ficha de “{funil.nome}”.
        </p>
        <input className="kb-in" style={{ width: "100%", marginBottom: 8 }} placeholder="Procurar campo…" value={filtro} onChange={(e) => setFiltro(e.target.value)} />
        {lista === null && <p style={{ fontSize: 13, color: "var(--muted)" }}>Perguntando ao Bitrix…</p>}
        <div className="kb-checks" style={{ maxHeight: 340 }}>
          {visiveis.map((c) => {
            const ja = jaTem.has(c.chave);
            return (
              <label key={c.chave} style={ja ? { opacity: 0.5 } : undefined}>
                <input type="checkbox" disabled={ja} checked={ja || marcados.has(c.chave)}
                  onChange={(e) => setMarcados((m) => { const n = new Set(m); if (e.target.checked) n.add(c.chave); else n.delete(c.chave); return n; })} />
                <span>{c.rotulo || c.chave} <span className="kb-tag">{NOME_TIPO[c.tipo] ?? c.tipo}</span> <span style={{ fontSize: 11, color: "var(--muted)" }}>{c.chave}{ja ? " · já está" : ""}</span></span>
              </label>
            );
          })}
          {lista && !visiveis.length && <span className="kb-campo__vazio">Nenhum campo.</span>}
        </div>
        {erro && <p className="kb-erro-txt">{erro}</p>}
        <div className="kb-form__acoes" style={{ marginTop: 12 }}>
          <Btn variant="ghost" onClick={onFechar} disabled={salvando}>Cancelar</Btn>
          <Btn variant="primary" onClick={() => void trazer()} disabled={!marcados.size || salvando}>{salvando ? "Trazendo…" : `Trazer ${marcados.size || ""}`}</Btn>
        </div>
      </div>
    </div>
  );
}
