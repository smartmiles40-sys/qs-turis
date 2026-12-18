// src/fin-stfv/CadastrosPages.tsx
// -----------------------------------------------------------------------------
// Cadastros do Financeiro - STFV (mapa §5.1–5.2, §8.1, §8.2, §8.5 e §9.1):
// Contas financeiras, Categorias financeiras, Centros de custo, Clientes e
// fornecedores, e o Histórico (trilha de auditoria).
// -----------------------------------------------------------------------------
import { useEffect, useMemo, useState } from "react";
import { fin, ok, todos, type Categoria, type CentroCusto, type Conta, type Contato, type Historico, type Pessoa } from "./db";
import { brl, dataBR, hoje, lerValor, periodoDoMes, semAcento, type Periodo } from "./fmt";
import { saldos } from "./api";
import { LINHAS_DRE } from "./relatorios";
import { pendenciasPorConta } from "./conciliacao";
import ImportarModal from "./ImportarModal";
import { CadastroPessoa, lerPessoa } from "@/clientes/cadastro";
import { camposDaFicha, ehCpf, fichaDoCpf, garantirFicha, outroComMesmoDocumento, sincronizarClientesComFichas, soDigitosCpf } from "./fichaUnica";
import { baixarCsv } from "./csv";
import { Botao, Campo, Entrada, MenuAcoes, Modal, PeriodoFiltro, Sel, msgErro, useAviso, useCad } from "./comp";

const TIPOS_CONTA: { id: string; rotulo: string; dica?: string }[] = [
  { id: "corrente", rotulo: "Conta corrente" }, { id: "caixinha", rotulo: "Conta Caixinha" }, { id: "cartao_credito", rotulo: "Cartão de crédito" },
  { id: "investimento", rotulo: "Investimento" }, { id: "poupanca", rotulo: "Conta poupança" },
  { id: "recebimento", rotulo: "Conta recebimento", dica: "PagBank, Stone, PayPal…" }, { id: "aplicacao_automatica", rotulo: "Aplicação automática" },
  { id: "outras", rotulo: "Outras contas", dica: "ex.: empréstimos de sócios" },
];
const rotuloTipoConta = (t: string) => TIPOS_CONTA.find((x) => x.id === t)?.rotulo ?? t;

// ── Contas financeiras ───────────────────────────────────────────────────────
export function ContasFinanceirasPage() {
  const cad = useCad();
  const [aviso, avisar] = useAviso();
  const [busca, setBusca] = useState("");
  const [sal, setSal] = useState<Record<string, number>>({});
  const [editar, setEditar] = useState<Conta | "nova" | null>(null);
  const [pend, setPend] = useState<Record<string, number>>({});
  useEffect(() => {
    saldos().then(setSal).catch((e) => avisar(msgErro(e), true));
    pendenciasPorConta().then(setPend).catch(() => undefined);
  }, [cad.contas, avisar]);
  const irConc = (id: string) => { try { sessionStorage.setItem("stfv_conc_conta", id); } catch { /* */ } window.location.hash = "#financeiro-stfv/conciliacao"; };
  const lista = cad.contas.filter((c) => !busca || semAcento(c.nome).includes(semAcento(busca)));
  const total = cad.contas.filter((c) => c.ativa).reduce((s, c) => s + (sal[c.id] ?? 0), 0);
  return (
    <div>
      <div className="stfv-barra">
        <Botao variante="primario" onClick={() => setEditar("nova")}>Nova conta financeira</Botao>
        <input className="rel-input" style={{ maxWidth: 280 }} placeholder="Pesquise pelo nome da conta" value={busca} onChange={(e) => setBusca(e.target.value)} />
        <span style={{ marginLeft: "auto", fontSize: 13 }}>Saldo total (contas ativas): <b>R$ {brl(total)}</b></span>
      </div>
      <div className="rel-card" style={{ overflowX: "auto" }}>
        <table className="stfv-tab" style={{ minWidth: 720 }}>
          <thead><tr><th>Nome da conta</th><th>Tipo de conta</th><th>Banco</th><th className="num">Saldo inicial</th><th className="num">Saldo atual</th><th>Conciliações</th><th>Extrato bancário</th><th>Situação</th><th /></tr></thead>
          <tbody>
            {lista.map((c) => (
              <tr key={c.id}>
                <td style={{ fontWeight: 600 }}>{c.nome}{c.padrao ? <span className="stfv-tag" style={{ marginLeft: 6 }}>Padrão</span> : null}
                  {c.conta_vinculada_id ? <div style={{ fontSize: 11.5, color: "var(--ink3)" }}>Vinculada a {cad.contas.find((x) => x.id === c.conta_vinculada_id)?.nome}</div> : null}</td>
                <td>{rotuloTipoConta(c.tipo)}</td>
                <td>{c.banco ?? "—"}</td>
                <td className="num">{brl(c.saldo_inicial)}{c.saldo_inicial_data ? <div style={{ fontSize: 11, color: "var(--ink3)" }}>em {dataBR(c.saldo_inicial_data)}</div> : null}</td>
                <td className="num" style={{ fontWeight: 600, color: (sal[c.id] ?? 0) < 0 ? "var(--err-ink)" : undefined }}>{brl(sal[c.id] ?? c.saldo_inicial)}</td>
                <td>{pend[c.id] ? <button type="button" className="stfv-sit" style={{ background: "var(--warn-bg)", color: "var(--warn-ink)" }} onClick={() => irConc(c.id)}>{pend[c.id]} pendência(s)</button>
                  : <span className="stfv-sit" style={{ background: "var(--ok-bg, #E7F6EC)", color: "var(--green, #15803D)" }}>Sem pendências</span>}</td>
                <td><button type="button" style={{ color: "var(--rel-ink)", fontWeight: 600, fontSize: 13 }} onClick={() => irConc(c.id)}>Importar</button></td>
                <td>{c.ativa ? "Ativa" : "Inativa"}</td>
                <td><MenuAcoes itens={[
                  { rotulo: "Editar", onClick: () => setEditar(c) },
                  { rotulo: "Movimentações", onClick: () => { try { sessionStorage.setItem("stfv_mov_conta", c.id); } catch { /* */ } window.location.hash = "#financeiro-stfv/movimentacoes"; } },
                  { rotulo: c.ativa ? "Inativar" : "Ativar", onClick: async () => { try { ok(await fin.from("stfv_contas").update({ ativa: !c.ativa }).eq("id", c.id)); await cad.recarregar(); } catch (e) { avisar(msgErro(e), true); } } },
                  { rotulo: "Excluir", perigo: true, onClick: async () => { if (!confirm(`Excluir a conta "${c.nome}"? Só é possível se não tiver movimentação.`)) return; try { ok(await fin.from("stfv_contas").delete().eq("id", c.id)); await cad.recarregar(); avisar("Conta excluída."); } catch (e) { avisar("Não excluiu: a conta tem movimentação. Inative em vez de excluir.", true); void e; } } },
                ]} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {editar && <ContaModal conta={editar === "nova" ? null : editar} onFechar={() => setEditar(null)} onSalvo={async (m) => { await cad.recarregar(); avisar(m); }} />}
      {aviso}
    </div>
  );
}

function ContaModal({ conta, onFechar, onSalvo }: { conta: Conta | null; onFechar: () => void; onSalvo: (m: string) => void }) {
  const cad = useCad();
  const [f, setF] = useState({
    nome: conta?.nome ?? "", tipo: conta?.tipo ?? "corrente", banco: conta?.banco ?? "", agencia: conta?.agencia ?? "", numero: conta?.numero ?? "",
    modalidade: conta?.modalidade ?? "pj", conta_vinculada_id: conta?.conta_vinculada_id ?? "", saldo_inicial: brl(conta?.saldo_inicial ?? 0),
    saldo_inicial_data: conta?.saldo_inicial_data ?? "", padrao: conta?.padrao ?? false,
  });
  const [erro, setErro] = useState<string | null>(null);
  const set = (k: keyof typeof f, v: string | boolean) => setF((x) => ({ ...x, [k]: v }));
  async function salvar() {
    if (!f.nome.trim()) return setErro("Dê um nome para identificar esta conta depois.");
    try {
      const dados = { ...f, nome: f.nome.trim(), banco: f.banco || null, agencia: f.agencia || null, numero: f.numero || null,
        conta_vinculada_id: f.conta_vinculada_id || null, saldo_inicial: lerValor(f.saldo_inicial), saldo_inicial_data: f.saldo_inicial_data || null };
      if (f.padrao) ok(await fin.from("stfv_contas").update({ padrao: false }).neq("id", conta?.id ?? "00000000-0000-0000-0000-000000000000"));
      if (conta) ok(await fin.from("stfv_contas").update(dados).eq("id", conta.id));
      else ok(await fin.from("stfv_contas").insert({ ...dados, ordem: cad.contas.length }));
      onSalvo(conta ? "Conta atualizada." : "Conta cadastrada."); onFechar();
    } catch (e) { setErro(msgErro(e)); }
  }
  return (
    <Modal aberto titulo={conta ? "Editar conta financeira" : "Cadastrar conta financeira"} onFechar={onFechar} largura={720}
      rodape={<><Botao variante="fantasma" onClick={onFechar}>Cancelar</Botao><Botao variante="primario" onClick={salvar}>Salvar</Botao></>}>
      {erro && <p role="alert" style={{ color: "var(--err-ink)", fontSize: 13, marginBottom: 8 }}>{erro}</p>}
      <div className="stfv-sec" style={{ marginTop: 0 }}>Escolha o tipo de conta *</div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 8 }}>
        {TIPOS_CONTA.map((t) => (
          <label key={t.id} className="rel-card" style={{ padding: "8px 10px", display: "flex", gap: 8, alignItems: "flex-start", fontSize: 13, cursor: "pointer", borderColor: f.tipo === t.id ? "var(--rel)" : undefined }}>
            <input type="radio" checked={f.tipo === t.id} onChange={() => set("tipo", t.id)} style={{ marginTop: 3 }} />
            <span>{t.rotulo}{t.dica ? <span style={{ display: "block", fontSize: 11, color: "var(--ink3)" }}>{t.dica}</span> : null}</span>
          </label>
        ))}
      </div>
      <div className="stfv-sec">Preencha os dados</div>
      <div className="stfv-grid">
        <Campo rotulo="Nome da conta *" dica="Dê um nome para identificar esta conta depois"><Entrada value={f.nome} onChange={(e) => set("nome", e.target.value)} /></Campo>
        <Campo rotulo="Banco"><Entrada value={f.banco} onChange={(e) => set("banco", e.target.value)} /></Campo>
        <Campo rotulo="Agência (sem dígito)"><Entrada value={f.agencia} onChange={(e) => set("agencia", e.target.value)} /></Campo>
        <Campo rotulo="Conta (com dígito)"><Entrada value={f.numero} onChange={(e) => set("numero", e.target.value)} /></Campo>
        <Campo rotulo="Modalidade da conta">
          <Sel value={f.modalidade} onChange={(e) => set("modalidade", e.target.value)}><option value="pj">Conta empresarial (PJ)</option><option value="pf">Conta pessoal (PF)</option></Sel>
        </Campo>
        {(f.tipo === "cartao_credito" || f.tipo === "investimento" || f.tipo === "aplicacao_automatica") && (
          <Campo rotulo="Vinculada à conta">
            <Sel value={f.conta_vinculada_id} onChange={(e) => set("conta_vinculada_id", e.target.value)}>
              <option value="">Nenhuma</option>
              {cad.contas.filter((c) => c.id !== conta?.id).map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
            </Sel>
          </Campo>
        )}
        <Campo rotulo="Saldo inicial" dica="Base do saldo no extrato e no fluxo de caixa."><Entrada inputMode="decimal" value={f.saldo_inicial} onChange={(e) => set("saldo_inicial", e.target.value)} /></Campo>
        <Campo rotulo="Data do saldo inicial" dica="Movimentos antes desta data não entram no saldo."><Entrada type="date" value={f.saldo_inicial_data} onChange={(e) => set("saldo_inicial_data", e.target.value)} /></Campo>
      </div>
      <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13, marginTop: 12 }}>
        <input type="checkbox" className="stfv-chk" checked={f.padrao} onChange={(e) => set("padrao", e.target.checked)} /> Use esta conta como padrão ao criar receitas e despesas.
      </label>
    </Modal>
  );
}

// ── Categorias financeiras ───────────────────────────────────────────────────
export function CategoriasPage() {
  const cad = useCad();
  const [aviso, avisar] = useAviso();
  const [aba, setAba] = useState<"receita" | "despesa">("receita");
  const [busca, setBusca] = useState("");
  const [abertos, setAbertos] = useState<Set<string>>(new Set());
  const [editar, setEditar] = useState<{ cat: Categoria | null; grupo: string | null } | null>(null);
  const q = semAcento(busca);
  const grupos = cad.categorias.filter((c) => c.tipo === aba && c.eh_grupo);
  const filhas = (g: string | null) => cad.categorias.filter((c) => c.tipo === aba && !c.eh_grupo && c.grupo_id === g && (!q || semAcento(c.nome).includes(q)));
  async function excluir(c: Categoria) {
    if (!confirm(`Excluir a categoria "${c.nome}"?`)) return;
    try { ok(await fin.from("stfv_categorias").delete().eq("id", c.id)); await cad.recarregar(); avisar("Categoria excluída."); }
    catch { avisar("Não excluiu: a categoria está em uso em lançamentos. Inative em vez de excluir.", true); }
  }
  async function alternar(c: Categoria) {
    try { ok(await fin.from("stfv_categorias").update({ ativa: !c.ativa }).eq("id", c.id)); await cad.recarregar(); } catch (e) { avisar(msgErro(e), true); }
  }
  const linhaCat = (c: Categoria, recuo: boolean) => (
    <tr key={c.id}>
      <td style={{ paddingLeft: recuo ? 36 : 12, color: c.ativa ? undefined : "var(--ink3)" }}>{c.nome}{!c.ativa ? " (inativa)" : ""}</td>
      <td style={{ width: 1, whiteSpace: "nowrap" }}>
        <Botao variante="fantasma" onClick={() => setEditar({ cat: c, grupo: c.grupo_id })}>Editar</Botao>
        <Botao variante="fantasma" onClick={() => alternar(c)}>{c.ativa ? "Inativar" : "Ativar"}</Botao>
        <Botao variante="fantasma" onClick={() => excluir(c)}>Excluir</Botao>
      </td>
    </tr>
  );
  return (
    <div>
      <div className="stfv-barra">
        <Botao variante="primario" onClick={() => setEditar({ cat: null, grupo: null })}>Cadastrar {aba === "receita" ? "categoria de receita" : "categoria de despesa"}</Botao>
        <input className="rel-input" style={{ maxWidth: 260 }} placeholder="Pesquisar" value={busca} onChange={(e) => setBusca(e.target.value)} />
        <div className="qs-seg" role="tablist">
          <button type="button" role="tab" aria-selected={aba === "receita"} onClick={() => setAba("receita")}>Categorias de receita</button>
          <button type="button" role="tab" aria-selected={aba === "despesa"} onClick={() => setAba("despesa")}>Categorias de despesa</button>
        </div>
      </div>
      <div className="rel-card" style={{ overflowX: "auto" }}>
        <table className="stfv-tab">
          <thead><tr><th>Nome da categoria</th><th /></tr></thead>
          <tbody>
            {grupos.map((g) => {
              const fs = filhas(g.id);
              if (q && !fs.length) return null;
              const aberto = !!q || abertos.has(g.id);
              return [
                <tr key={g.id}>
                  <td style={{ fontWeight: 700, cursor: "pointer" }} onClick={() => setAbertos((s) => { const n = new Set(s); if (n.has(g.id)) n.delete(g.id); else n.add(g.id); return n; })}>
                    {aberto ? "▾" : "▸"} {g.codigo} {g.nome} <span style={{ fontWeight: 400, color: "var(--ink3)", fontSize: 12 }}>({fs.length})</span>
                  </td>
                  <td style={{ width: 1, whiteSpace: "nowrap" }}>
                    <Botao variante="fantasma" onClick={() => setEditar({ cat: null, grupo: g.id })}>+ Subcategoria</Botao>
                    <Botao variante="fantasma" onClick={() => setEditar({ cat: g, grupo: null })}>Editar</Botao>
                  </td>
                </tr>,
                ...(aberto ? fs.map((c) => linhaCat(c, true)) : []),
              ];
            })}
            {filhas(null).map((c) => linhaCat(c, false))}
          </tbody>
        </table>
      </div>
      {editar && <CategoriaModal tipo={aba} cat={editar.cat} grupoInicial={editar.grupo} onFechar={() => setEditar(null)} onSalvo={async (m) => { await cad.recarregar(); avisar(m); }} />}
      {aviso}
    </div>
  );
}

function CategoriaModal({ tipo, cat, grupoInicial, onFechar, onSalvo }: { tipo: "receita" | "despesa"; cat: Categoria | null; grupoInicial: string | null; onFechar: () => void; onSalvo: (m: string) => void }) {
  const cad = useCad();
  const ehGrupo = !!cat?.eh_grupo;
  const [nome, setNome] = useState(cat?.nome ?? "");
  const [codigo, setCodigo] = useState(cat?.codigo ?? "");
  const [grupo, setGrupo] = useState(cat ? cat.grupo_id ?? "" : grupoInicial ?? "");
  const [dreLinha, setDreLinha] = useState(cat?.dre_linha ?? "");
  const [erro, setErro] = useState<string | null>(null);
  const grupos = cad.categorias.filter((c) => c.tipo === tipo && c.eh_grupo);
  async function salvar() {
    if (!nome.trim()) return setErro("Informe a descrição.");
    try {
      if (cat) ok(await fin.from("stfv_categorias").update(ehGrupo ? { nome: nome.trim(), codigo: codigo || null, dre_linha: dreLinha || null } : { nome: nome.trim(), grupo_id: grupo || null, dre_linha: dreLinha || null }).eq("id", cat.id));
      else ok(await fin.from("stfv_categorias").insert({ tipo, nome: nome.trim(), grupo_id: grupo || null, dre_linha: dreLinha || null, ordem: 50000 }));
      onSalvo("Categoria salva."); onFechar();
    } catch (e) { setErro(msgErro(e)); }
  }
  const titulo = cat ? (ehGrupo ? "Editar categoria" : `Editar subcategoria de ${tipo === "receita" ? "receitas" : "despesas"}`) : `Criar subcategoria de ${tipo === "receita" ? "receitas" : "despesas"}`;
  return (
    <Modal aberto titulo={titulo} onFechar={onFechar} largura={520}
      rodape={<><Botao variante="fantasma" onClick={onFechar}>Cancelar</Botao><Botao variante="primario" onClick={salvar}>Salvar</Botao></>}>
      {erro && <p role="alert" style={{ color: "var(--err-ink)", fontSize: 13, marginBottom: 8 }}>{erro}</p>}
      <div style={{ display: "grid", gap: 12 }}>
        {ehGrupo && <Campo rotulo="Código"><Entrada value={codigo} onChange={(e) => setCodigo(e.target.value)} /></Campo>}
        <Campo rotulo="Descrição *"><Entrada value={nome} onChange={(e) => setNome(e.target.value)} /></Campo>
        {!ehGrupo && (
          <Campo rotulo="Aparecerá dentro da categoria" dica="Vazio = categoria de 1º nível.">
            <Sel value={grupo} onChange={(e) => setGrupo(e.target.value)}>
              <option value="">(1º nível)</option>
              {grupos.map((g) => <option key={g.id} value={g.id}>{g.codigo} {g.nome}</option>)}
            </Sel>
          </Campo>
        )}
        <Campo rotulo="Linha do DRE" dica={ehGrupo ? "Todas as categorias do grupo caem nesta linha (a não ser que a categoria tenha a própria)." : "Vazio = usa a linha do grupo."}>
          <Sel value={dreLinha} onChange={(e) => setDreLinha(e.target.value)}>
            <option value="">{ehGrupo ? "Não classificado (06)" : "Igual à do grupo"}</option>
            {LINHAS_DRE.map((l) => <option key={l.id} value={l.id}>{l.id} {l.nome}</option>)}
          </Sel>
        </Campo>
      </div>
    </Modal>
  );
}

// ── Centros de custo ─────────────────────────────────────────────────────────
export function CentrosCustoPage() {
  const cad = useCad();
  const [aviso, avisar] = useAviso();
  const [aba, setAba] = useState<"ativos" | "inativos" | "todos">("ativos");
  const [busca, setBusca] = useState("");
  const [editar, setEditar] = useState<CentroCusto | "novo" | null>(null);
  const lista = cad.centros.filter((c) => (aba === "todos" || (aba === "ativos") === c.ativo) && (!busca || semAcento(`${c.codigo ?? ""} ${c.nome}`).includes(semAcento(busca))));
  const n = (a: boolean) => cad.centros.filter((c) => c.ativo === a).length;
  return (
    <div>
      <div className="stfv-barra">
        <Botao variante="primario" onClick={() => setEditar("novo")}>Novo centro de custo</Botao>
        <input className="rel-input" style={{ maxWidth: 260 }} placeholder="Pesquisar" value={busca} onChange={(e) => setBusca(e.target.value)} />
        <div className="qs-seg" role="tablist">
          <button type="button" role="tab" aria-selected={aba === "ativos"} onClick={() => setAba("ativos")}>Ativos <span className="qs-seg__n">{n(true)}</span></button>
          <button type="button" role="tab" aria-selected={aba === "inativos"} onClick={() => setAba("inativos")}>Inativos <span className="qs-seg__n">{n(false)}</span></button>
          <button type="button" role="tab" aria-selected={aba === "todos"} onClick={() => setAba("todos")}>Todos <span className="qs-seg__n">{cad.centros.length}</span></button>
        </div>
      </div>
      <div className="rel-card" style={{ overflowX: "auto" }}>
        <table className="stfv-tab">
          <thead><tr><th>Código</th><th>Nome</th><th>Situação</th><th /></tr></thead>
          <tbody>
            {lista.map((c) => (
              <tr key={c.id}>
                <td>{c.codigo ?? "—"}</td><td>{c.nome}</td>
                <td><span className="stfv-sit" style={c.ativo ? { background: "var(--ok-bg, #E7F6EC)", color: "var(--green, #15803D)" } : { background: "var(--card2)", color: "var(--ink3)" }}>{c.ativo ? "Ativo" : "Inativo"}</span></td>
                <td><MenuAcoes itens={[
                  { rotulo: "Editar", onClick: () => setEditar(c) },
                  { rotulo: c.ativo ? "Inativar" : "Ativar", onClick: async () => { try { ok(await fin.from("stfv_centros_custo").update({ ativo: !c.ativo }).eq("id", c.id)); await cad.recarregar(); } catch (e) { avisar(msgErro(e), true); } } },
                  { rotulo: "Excluir", perigo: true, onClick: async () => { if (!confirm(`Excluir "${c.nome}"?`)) return; try { ok(await fin.from("stfv_centros_custo").delete().eq("id", c.id)); await cad.recarregar(); avisar("Centro de custo excluído."); } catch (e) { avisar(msgErro(e), true); } } },
                ]} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {editar && <CentroModal centro={editar === "novo" ? null : editar} onFechar={() => setEditar(null)} onSalvo={async (m) => { await cad.recarregar(); avisar(m); }} />}
      {aviso}
    </div>
  );
}

function CentroModal({ centro, onFechar, onSalvo }: { centro: CentroCusto | null; onFechar: () => void; onSalvo: (m: string) => void }) {
  const [codigo, setCodigo] = useState(centro?.codigo ?? "");
  const [nome, setNome] = useState(centro?.nome ?? "");
  const [erro, setErro] = useState<string | null>(null);
  async function salvar() {
    if (!nome.trim()) return setErro("Informe o nome.");
    try {
      const d = { codigo: codigo.trim() || null, nome: nome.trim() };
      if (centro) ok(await fin.from("stfv_centros_custo").update(d).eq("id", centro.id)); else ok(await fin.from("stfv_centros_custo").insert(d));
      onSalvo("Centro de custo salvo."); onFechar();
    } catch (e) { setErro(msgErro(e)); }
  }
  return (
    <Modal aberto titulo={centro ? "Editar centro de custo" : "Novo centro de custo"} onFechar={onFechar} largura={480}
      rodape={<><Botao variante="fantasma" onClick={onFechar}>Cancelar</Botao><Botao variante="primario" onClick={salvar}>Salvar</Botao></>}>
      {erro && <p role="alert" style={{ color: "var(--err-ink)", fontSize: 13, marginBottom: 8 }}>{erro}</p>}
      <div className="stfv-sec" style={{ marginTop: 0 }}>Informações gerais</div>
      <div style={{ display: "grid", gap: 12 }}>
        <Campo rotulo="Código"><Entrada value={codigo} onChange={(e) => setCodigo(e.target.value)} /></Campo>
        <Campo rotulo="Nome *"><Entrada value={nome} onChange={(e) => setNome(e.target.value)} /></Campo>
      </div>
    </Modal>
  );
}

// ── Clientes e fornecedores ──────────────────────────────────────────────────
export function PessoasPage({ papel }: { papel: "cliente" | "fornecedor" }) {
  const cad = useCad();
  const [aviso, avisar] = useAviso();
  const [aba, setAba] = useState<"ativo" | "inativo" | "todos">("ativo");
  const [busca, setBusca] = useState("");
  const [editar, setEditar] = useState<Pessoa | "nova" | null>(null);
  const [importar, setImportar] = useState(false);
  const [pagina, setPagina] = useState(0);
  const POR = 50;
  const lista = useMemo(() => cad.pessoas.filter((p) => p[papel] && (aba === "todos" || (aba === "ativo") === p.ativo)
    && (!busca || semAcento(`${p.nome} ${p.nome_fantasia ?? ""} ${p.documento ?? ""} ${p.emails ?? ""}`).includes(semAcento(busca)))), [cad.pessoas, papel, aba, busca]);
  useEffect(() => { setPagina(0); }, [busca, aba]);
  const paginas = Math.max(1, Math.ceil(lista.length / POR));
  // 15/12: cliente = ficha única do QS (ligada pelo CPF). Ao abrir a lista, traz o que mudou nas fichas.
  const [sincronizando, setSincronizando] = useState(false);
  async function sincronizar(silencioso: boolean) {
    setSincronizando(true);
    try {
      const r = await sincronizarClientesComFichas();
      if (r.atualizados) await cad.recarregar();
      if (!silencioso) avisar(`${r.ligados} de ${r.comCpf} clientes com CPF estão ligados à ficha única; ${r.atualizados} atualizado(s) agora.`);
    } catch (e) { if (!silencioso) avisar(msgErro(e), true); } finally { setSincronizando(false); }
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (papel === "cliente") void sincronizar(true); }, [papel]);
  return (
    <div>
      <div className="stfv-barra">
        <Botao variante="primario" onClick={() => setEditar("nova")}>Cadastrar {papel}</Botao>
        {papel === "cliente" && <Botao disabled={sincronizando} onClick={() => void sincronizar(false)}>{sincronizando ? "Atualizando…" : "Atualizar com a ficha única"}</Botao>}
        <Botao onClick={() => setImportar(true)}>Importar</Botao>
        <Botao disabled={!lista.length} onClick={() => baixarCsv(`${papel === "cliente" ? "clientes" : "fornecedores"}.csv`, ["Nome", "Tipo", "CPF/CNPJ", "E-mail", "Telefone comercial", "Celular", "CEP", "Endereço", "Número", "Complemento", "Bairro", "Cidade", "Estado", "Situação"],
          lista.map((p) => [p.nome, p.tipo_pessoa === "J" ? "Jurídica" : p.tipo_pessoa === "E" ? "Estrangeira" : "Física", p.documento ?? "", p.emails ?? "", p.telefone_comercial ?? "", p.celular ?? "", p.cep ?? "", p.endereco ?? "", p.numero ?? "", p.complemento ?? "", p.bairro ?? "", p.cidade ?? "", p.estado ?? "", p.ativo ? "Ativo" : "Inativo"]))}>Exportar</Botao>
        <Botao onClick={() => window.print()}>Imprimir</Botao>
        <input className="rel-input" style={{ maxWidth: 280 }} placeholder="Pesquisar" value={busca} onChange={(e) => setBusca(e.target.value)} />
        <div className="qs-seg" role="tablist">
          {(["ativo", "inativo", "todos"] as const).map((a) => <button key={a} type="button" role="tab" aria-selected={aba === a} onClick={() => setAba(a)}>{a === "ativo" ? "Ativo" : a === "inativo" ? "Inativo" : "Todos"}</button>)}
        </div>
      </div>
      <div className="rel-card" style={{ overflowX: "auto" }}>
        <table className="stfv-tab" style={{ minWidth: 720 }}>
          <thead><tr><th>Nome</th><th>CPF / CNPJ / ID Estrangeiro</th><th>E-mail</th><th>Telefone</th><th>Situação</th><th /></tr></thead>
          <tbody>
            {!lista.length && <tr><td colSpan={6} style={{ color: "var(--ink3)", padding: 24, textAlign: "center" }}>Nenhum cadastro.</td></tr>}
            {lista.slice(pagina * POR, (pagina + 1) * POR).map((p) => (
              <tr key={p.id} style={{ cursor: "pointer" }} onClick={() => setEditar(p)}>
                <td style={{ fontWeight: 600 }}>{p.nome}</td><td>{p.documento ?? "—"}</td><td>{p.emails ?? "—"}</td><td>{p.celular ?? p.telefone_comercial ?? "—"}</td>
                <td>{p.ativo ? "Ativo" : "Inativo"}</td>
                <td onClick={(e) => e.stopPropagation()}><MenuAcoes itens={[
                  { rotulo: "Editar", onClick: () => setEditar(p) },
                  { rotulo: p.ativo ? "Inativar" : "Ativar", onClick: async () => { try { ok(await fin.from("stfv_pessoas").update({ ativo: !p.ativo }).eq("id", p.id)); await cad.recarregar(); } catch (e) { avisar(msgErro(e), true); } } },
                  { rotulo: "Excluir", perigo: true, onClick: async () => { if (!confirm(`Excluir "${p.nome}"?`)) return; try { ok(await fin.from("stfv_pessoas").delete().eq("id", p.id)); await cad.recarregar(); avisar("Cadastro excluído."); } catch (e) { avisar(msgErro(e), true); } } },
                ]} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="stfv-rod" style={{ justifyContent: "space-between" }}>
          <span>{lista.length} cadastro(s)</span>
          <span style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <Botao variante="fantasma" disabled={pagina === 0} onClick={() => setPagina((x) => x - 1)}>Anterior</Botao>
            <span>Página {pagina + 1} de {paginas}</span>
            <Botao variante="fantasma" disabled={pagina >= paginas - 1} onClick={() => setPagina((x) => x + 1)}>Próxima</Botao>
          </span>
        </div>
      </div>
      {importar && <ImportarModal alvo={{ tipo: "pessoa", papel }} onFechar={() => setImportar(false)} onFeito={(m) => avisar(m)} />}
      {editar && <PessoaModal pessoa={editar === "nova" ? null : editar} papel={papel} onFechar={() => setEditar(null)} onSalvo={async (m) => { await cad.recarregar(); avisar(m); }} />}
      {aviso}
    </div>
  );
}

/** 15/12 (Milena): exportado — o "+ Cadastrar" do campo Cliente/Fornecedor abre ESTE formulário (CPF/CNPJ, contato…) já com o nome digitado. */
export function PessoaModal({ pessoa, papel, onFechar, onSalvo, nomeInicial, onCriada }: {
  pessoa: Pessoa | null; papel: "cliente" | "fornecedor"; onFechar: () => void; onSalvo: (m: string) => void;
  nomeInicial?: string; onCriada?: (id: string) => void;
}) {
  const vazio: Partial<Pessoa> = { tipo_pessoa: "F", nome: nomeInicial ?? "", cliente: papel === "cliente", fornecedor: papel === "fornecedor", transportadora: false, pais: "Brasil", indicador_ie: "Não Contribuinte", contatos: [], ativo: true };
  const [p, setP] = useState<Partial<Pessoa>>(pessoa ?? vazio);
  const [erro, setErro] = useState<string | null>(null);
  const set = <K extends keyof Pessoa>(k: K, v: Pessoa[K] | null) => setP((x) => ({ ...x, [k]: v }));
  const txt = (k: keyof Pessoa) => ({ value: (p[k] as string | null) ?? "", disabled: travado(k), title: travado(k) ? "Vem da ficha única: edite na ficha acima." : undefined,
    onChange: (e: { target: { value: string } }) => set(k, (e.target.value || null) as never) });
  const pj = p.tipo_pessoa === "J";
  const [buscando, setBuscando] = useState(false);
  // 15/12: cliente pessoa física com CPF = a FICHA ÚNICA do QS (a mesma do Rel/Ops/Comercial).
  const ehClientePF = !!p.cliente && p.tipo_pessoa !== "J";
  const cpf = ehClientePF && ehCpf(p.documento) ? soDigitosCpf(p.documento) : "";
  const [fichaId, setFichaId] = useState<string | null>(null);
  const [procurandoFicha, setProcurandoFicha] = useState(false);
  useEffect(() => {
    if (!cpf) { setFichaId(null); return; }
    let vivo = true;
    setProcurandoFicha(true);
    fichaDoCpf(cpf).then(async (id) => {
      if (!vivo) return;
      setFichaId(id);
      if (id) { const f = await lerPessoa(id); if (vivo && f) setP((x) => ({ ...x, ...camposDaFicha(f, x) })); }
    }).catch(() => { if (vivo) setFichaId(null); }).finally(() => { if (vivo) setProcurandoFicha(false); });
    return () => { vivo = false; };
  }, [cpf]);
  const DA_FICHA = new Set<keyof Pessoa>(["nome", "documento", "nascimento", "emails", "celular", "cep", "endereco", "numero", "complemento", "bairro", "cidade", "estado"]);
  const travado = (k: keyof Pessoa) => !!fichaId && DA_FICHA.has(k);
  async function buscarCep() {
    const cep = (p.cep ?? "").replace(/\D/g, "");
    if (cep.length !== 8) return setErro("CEP precisa ter 8 números.");
    setBuscando(true);
    try {
      const r = await (await fetch(`https://viacep.com.br/ws/${cep}/json/`)).json();
      if (r.erro) throw new Error("CEP não encontrado.");
      setP((x) => ({ ...x, endereco: r.logradouro || x.endereco, bairro: r.bairro || x.bairro, cidade: r.localidade || x.cidade, estado: r.uf || x.estado, complemento: x.complemento || r.complemento || null }));
      setErro(null);
    } catch (e) { setErro(msgErro(e)); } finally { setBuscando(false); }
  }
  async function buscarCnpj() {
    const cnpj = (p.documento ?? "").replace(/\D/g, "");
    if (cnpj.length !== 14) return setErro("CNPJ precisa ter 14 números.");
    setBuscando(true);
    try {
      const res = await fetch(`https://brasilapi.com.br/api/cnpj/v1/${cnpj}`);
      if (!res.ok) throw new Error("CNPJ não encontrado.");
      const r = await res.json();
      setP((x) => ({ ...x, razao_social: r.razao_social || x.razao_social, nome: x.nome || r.nome_fantasia || r.razao_social, nome_fantasia: r.nome_fantasia || x.nome_fantasia,
        cep: r.cep || x.cep, endereco: r.logradouro || x.endereco, numero: r.numero || x.numero, complemento: r.complemento || x.complemento, bairro: r.bairro || x.bairro,
        cidade: r.municipio || x.cidade, estado: r.uf || x.estado, emails: x.emails || r.email || null, telefone_comercial: x.telefone_comercial || r.ddd_telefone_1 || null,
        optante_simples: r.opcao_pelo_simples ?? x.optante_simples, nascimento: x.nascimento || r.data_inicio_atividade || null }));
      setErro(null);
    } catch (e) { setErro(msgErro(e)); } finally { setBuscando(false); }
  }
  async function salvar() {
    if (!p.nome?.trim()) return setErro("Informe o nome.");
    if (!p.cliente && !p.fornecedor && !p.transportadora) return setErro("Selecione um ou mais perfis.");
    try {
      const dig = soDigitosCpf(p.documento);
      const pp: Partial<Pessoa> = { ...p };
      if (p.tipo_pessoa !== "E" && (dig.length === 11 || dig.length === 14)) {
        const outro = await outroComMesmoDocumento(dig, pessoa?.id);
        if (outro) return setErro(`Já existe um cadastro com este ${dig.length === 14 ? "CNPJ" : "CPF"}: ${outro.nome}. O CPF/CNPJ é único.`);
        pp.documento = dig;
      }
      // Cliente com CPF sem ficha única ainda: cria a ficha (Rel/Ops/Comercial passam a ver o mesmo cadastro).
      if (ehClientePF && ehCpf(pp.documento) && !fichaId) await garantirFicha(pp).catch(() => null);
      const { id, ...dados } = pp as Pessoa;
      const d = { ...dados, nome: p.nome!.trim(), atualizado_em: new Date().toISOString() };
      if (pessoa) ok(await fin.from("stfv_pessoas").update(d).eq("id", pessoa.id));
      else { const novo = ok(await fin.from("stfv_pessoas").insert(d).select("id").single()) as { id: string }; onCriada?.(novo.id); }
      void id;
      onSalvo("Cadastro salvo."); onFechar();
    } catch (e) { setErro(msgErro(e)); }
  }
  const contatos = (p.contatos ?? []) as Contato[];
  const setContato = (i: number, k: keyof Contato, v: string) => set("contatos", contatos.map((c, j) => (j === i ? { ...c, [k]: v } : c)) as never);
  return (
    <Modal aberto titulo={pessoa ? "Editar cadastro" : "Novo cadastro"} onFechar={onFechar} largura={900}
      rodape={<><Botao variante="fantasma" onClick={onFechar}>Cancelar</Botao><Botao variante="primario" onClick={salvar}>Salvar</Botao></>}>
      {erro && <p role="alert" style={{ color: "var(--err-ink)", fontSize: 13, marginBottom: 8 }}>{erro}</p>}
      {ehClientePF && (
        <div style={{ marginBottom: 14 }}>
          {procurandoFicha ? <p style={{ fontSize: 13, color: "var(--ink3)" }}>Procurando a ficha única deste CPF…</p>
            : fichaId ? (
              <>
                <p style={{ fontSize: 13, color: "var(--ink2)", margin: "0 0 8px" }}>
                  <b>Ficha única do cliente</b>: a mesma do Relacionamento, do Operacional e do Comercial. O que mudar aqui muda em todos. Nome, CPF, e-mail, telefone, nascimento e endereço vêm dela.
                </p>
                <CadastroPessoa clienteId={fichaId} onMudou={(f) => setP((x) => ({ ...x, ...camposDaFicha(f, x) }))} />
              </>
            ) : cpf ? <p style={{ fontSize: 13, color: "var(--ink2)" }}>Este CPF ainda não tem ficha única no QS. Ao salvar, a ficha é criada com estes dados e passa a ser a mesma em todo o sistema.</p>
            : <p style={{ fontSize: 13, color: "var(--ink2)" }}>Informe o <b>CPF</b> para ligar este cliente à ficha única (a mesma do Relacionamento, Operacional e Comercial).</p>}
        </div>
      )}
      <div className="stfv-sec" style={{ marginTop: 0 }}>Dados gerais</div>
      <div className="stfv-grid">
        <Campo rotulo="Tipo de pessoa *">
          <Sel value={p.tipo_pessoa} onChange={(e) => set("tipo_pessoa", e.target.value as Pessoa["tipo_pessoa"])}><option value="F">Física</option><option value="J">Jurídica</option><option value="E">Estrangeira</option></Sel>
        </Campo>
        <Campo rotulo={pj ? "CNPJ" : p.tipo_pessoa === "E" ? "ID Estrangeiro" : "CPF"}>
          <div style={{ display: "flex", gap: 6 }}><Entrada {...txt("documento")} />{pj && <Botao disabled={buscando} onClick={buscarCnpj}>Buscar dados</Botao>}</div>
        </Campo>
        {!pj && p.tipo_pessoa === "F" && <Campo rotulo="RG"><Entrada {...txt("rg")} /></Campo>}
        <Campo rotulo="Código do cadastro"><Entrada {...txt("codigo")} /></Campo>
        <Campo rotulo={pj ? "Nome *" : "Nome *"}><Entrada value={p.nome ?? ""} disabled={travado("nome")} onChange={(e) => set("nome", e.target.value)} /></Campo>
        {pj && <Campo rotulo="Nome fantasia"><Entrada {...txt("nome_fantasia")} /></Campo>}
      </div>
      <div style={{ display: "flex", gap: 18, marginTop: 10, fontSize: 13 }}>
        <span style={{ color: "var(--ink3)" }}>Perfis *</span>
        {(["cliente", "fornecedor", "transportadora"] as const).map((k) => (
          <label key={k} style={{ display: "flex", gap: 6, alignItems: "center" }}><input type="checkbox" className="stfv-chk" checked={!!p[k]} onChange={(e) => set(k, e.target.checked)} /> {k[0].toUpperCase() + k.slice(1)}</label>
        ))}
      </div>
      <div className="stfv-sec">Informações adicionais</div>
      <div className="stfv-grid">
        <Campo rotulo="E-mail(s)" dica="Separe por vírgula."><Entrada {...txt("emails")} /></Campo>
        <Campo rotulo="Telefone comercial"><Entrada {...txt("telefone_comercial")} /></Campo>
        <Campo rotulo="Telefone celular"><Entrada {...txt("celular")} /></Campo>
        <Campo rotulo={pj ? "Abertura da empresa" : "Data de nascimento"}><Entrada type="date" {...txt("nascimento")} /></Campo>
      </div>
      <div className="stfv-sec">Contato para cobrança e faturamento</div>
      <div className="stfv-grid">
        <Campo rotulo="E-mail(s)"><Entrada {...txt("cobranca_emails")} /></Campo>
        <Campo rotulo="Número do WhatsApp"><Entrada {...txt("cobranca_whatsapp")} /></Campo>
      </div>
      <div className="stfv-sec">Informações fiscais</div>
      <div className="stfv-grid">
        {pj && <Campo rotulo="Razão social"><Entrada {...txt("razao_social")} /></Campo>}
        {pj && <Campo rotulo="Optante pelo simples?"><Sel value={p.optante_simples ? "s" : "n"} onChange={(e) => set("optante_simples", e.target.value === "s")}><option value="n">Não</option><option value="s">Sim</option></Sel></Campo>}
        {pj && <Campo rotulo="Órgão público?"><Sel value={p.orgao_publico ? "s" : "n"} onChange={(e) => set("orgao_publico", e.target.value === "s")}><option value="n">Não</option><option value="s">Sim</option></Sel></Campo>}
        <Campo rotulo="Indicador de inscrição estadual *">
          <Sel value={p.indicador_ie ?? "Não Contribuinte"} onChange={(e) => set("indicador_ie", e.target.value)}>
            <option>Não Contribuinte</option><option>Contribuinte ICMS</option><option>Contribuinte isento</option>
          </Sel>
        </Campo>
        <Campo rotulo="Inscrição estadual"><Entrada {...txt("inscricao_estadual")} /></Campo>
        {pj && <Campo rotulo="Inscrição municipal"><Entrada {...txt("inscricao_municipal")} /></Campo>}
        {pj && <Campo rotulo="Inscrição suframa"><Entrada {...txt("inscricao_suframa")} /></Campo>}
      </div>
      <div className="stfv-sec">Endereço</div>
      <div className="stfv-grid">
        <Campo rotulo="CEP"><div style={{ display: "flex", gap: 6 }}><Entrada {...txt("cep")} /><Botao disabled={buscando} onClick={buscarCep}>Buscar dados</Botao></div></Campo>
        <Campo rotulo="País"><Entrada {...txt("pais")} /></Campo>
        <Campo rotulo="Endereço"><Entrada {...txt("endereco")} /></Campo>
        <Campo rotulo="Número"><Entrada {...txt("numero")} /></Campo>
        <Campo rotulo="Estado"><Entrada {...txt("estado")} /></Campo>
        <Campo rotulo="Cidade"><Entrada {...txt("cidade")} /></Campo>
        <Campo rotulo="Bairro"><Entrada {...txt("bairro")} /></Campo>
        <Campo rotulo="Complemento"><Entrada {...txt("complemento")} /></Campo>
      </div>
      <div className="stfv-sec">Outros contatos</div>
      {contatos.map((c, i) => (
        <div key={i} style={{ display: "grid", gridTemplateColumns: "repeat(5, 1fr) auto", gap: 8, marginBottom: 8, alignItems: "end" }}>
          <Campo rotulo="Pessoa de contato"><Entrada maxLength={40} value={c.nome} onChange={(e) => setContato(i, "nome", e.target.value)} /></Campo>
          <Campo rotulo="E-mail(s)"><Entrada value={c.emails} onChange={(e) => setContato(i, "emails", e.target.value)} /></Campo>
          <Campo rotulo="Telefone comercial"><Entrada value={c.telefone} onChange={(e) => setContato(i, "telefone", e.target.value)} /></Campo>
          <Campo rotulo="Telefone celular"><Entrada value={c.celular} onChange={(e) => setContato(i, "celular", e.target.value)} /></Campo>
          <Campo rotulo="Cargo"><Entrada value={c.cargo} onChange={(e) => setContato(i, "cargo", e.target.value)} /></Campo>
          <Botao variante="fantasma" aria-label="Remover contato" onClick={() => set("contatos", contatos.filter((_, j) => j !== i) as never)}>✕</Botao>
        </div>
      ))}
      <Botao variante="fantasma" onClick={() => set("contatos", [...contatos, { nome: "", emails: "", telefone: "", celular: "", cargo: "" }] as never)}>+ Adicionar contato</Botao>
      <div className="stfv-sec">Observações gerais</div>
      <textarea className="rel-input" rows={3} value={p.observacoes ?? ""} onChange={(e) => set("observacoes", e.target.value || null)} />
    </Modal>
  );
}

// ── Histórico ────────────────────────────────────────────────────────────────
export function HistoricoPage() {
  const [periodo, setPeriodo] = useState<Periodo>(() => periodoDoMes(hoje()));
  const [linhas, setLinhas] = useState<Historico[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [busca, setBusca] = useState("");
  const [pagina, setPagina] = useState(0);
  const POR = 50;
  useEffect(() => {
    let vivo = true;
    setLinhas(null);
    todos<Historico>((a, b) => fin.from("stfv_historico").select("id, em, user_email, acao, valor, tabela")
      .gte("em", `${periodo.de}T00:00:00-03:00`).lte("em", `${periodo.ate}T23:59:59-03:00`).order("em", { ascending: false }).order("id").range(a, b))
      .then((r) => { if (vivo) setLinhas(r); }).catch((e) => { if (vivo) setErro(msgErro(e)); });
    return () => { vivo = false; };
  }, [periodo]);
  useEffect(() => { setPagina(0); }, [busca, periodo]);
  const lista = (linhas ?? []).filter((h) => !busca || semAcento(`${h.acao} ${h.user_email ?? ""}`).includes(semAcento(busca)));
  const paginas = Math.max(1, Math.ceil(lista.length / POR));
  return (
    <div>
      <div className="stfv-barra">
        <PeriodoFiltro rotulo="Período" valor={periodo} onChange={setPeriodo} />
        <input className="rel-input" style={{ maxWidth: 280 }} placeholder="Pesquisar no período selecionado" value={busca} onChange={(e) => setBusca(e.target.value)} />
      </div>
      {erro && <p role="alert" style={{ color: "var(--err-ink)" }}>{erro}</p>}
      <div className="rel-card" style={{ overflowX: "auto" }}>
        <table className="stfv-tab" style={{ minWidth: 700 }}>
          <thead><tr><th>Data e hora</th><th>Usuário</th><th>Ação</th><th className="num">Valor (R$)</th></tr></thead>
          <tbody>
            {linhas === null && !erro && <tr><td colSpan={4} style={{ color: "var(--ink3)" }}>Carregando…</td></tr>}
            {linhas !== null && !lista.length && <tr><td colSpan={4} style={{ color: "var(--ink3)", padding: 24, textAlign: "center" }}>Nada registrado no período.</td></tr>}
            {lista.slice(pagina * POR, (pagina + 1) * POR).map((h) => (
              <tr key={h.id}>
                <td style={{ whiteSpace: "nowrap" }}>{new Date(h.em).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}</td>
                <td>{h.user_email ?? "sistema"}</td><td>{h.acao}</td><td className="num">{h.valor != null ? brl(Number(h.valor)) : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="stfv-rod" style={{ justifyContent: "space-between" }}>
          <span>{lista.length} evento(s)</span>
          <span style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <Botao variante="fantasma" disabled={pagina === 0} onClick={() => setPagina((x) => x - 1)}>Anterior</Botao>
            <span>Página {pagina + 1} de {paginas}</span>
            <Botao variante="fantasma" disabled={pagina >= paginas - 1} onClick={() => setPagina((x) => x + 1)}>Próxima</Botao>
          </span>
        </div>
      </div>
    </div>
  );
}
