// src/components/sdr/settings/AcessosDono.tsx
// -----------------------------------------------------------------------------
// Configurações › Acessos por módulo (Everton, 17/12/2026): cria usuário e senha
// e escolhe os módulos. Só aparece no usuário do dono (ehDono em fin-stfv/acesso).
// O QS grava por /api/admin-user (que confere admin). O Financeiro - STFV grava
// pela função usuarios-fin, que exige o LOGIN DO FINANCEIRO com papel "dono":
// administrador do QS não libera esse módulo.
// -----------------------------------------------------------------------------
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { supabase } from "@/lib/supabase";
import { useQsAuth } from "@/contexts/QsAuthContext";
import { createQsAuthUser, updateQsAuthUser } from "@/lib/adminUsers";
import { Aviso, Botao, Campo, Entrada, Etiqueta, Modal } from "@/rel/ui";
import { concederFin, entrarNoFin, listarMembros, papelNoFin, removerFin, type MembroFin, type NivelFin } from "@/fin-stfv/usuarios";
import { MODULOS, gerarSenha, modulosDaPessoa, papelDosModulos, type Modulo } from "./acessosRegras";
import type { SdrUser } from "../types";

// Cores e campo presos a este pedaço: o REL_CSS inteiro mexe no :root e não pode entrar no Comercial.
const CSS = `
.acessos-dono { --rel: #0E7C6A; --rel-hover: #0B6B5C; --rel-ink: #0B6B5C; --rel-soft: #E4F4EF; }
html.dark .acessos-dono { --rel-ink: #3CCFB3; --rel-soft: rgba(43, 192, 166, .14); }
.acessos-dono .rel-input { width: 100%; padding: 8px 11px; border-radius: 10px; border: 1px solid var(--line); background: var(--card); color: var(--ink); font-size: 14px; }
.acessos-dono .rel-input::placeholder { color: var(--ink3); }
.acessos-dono .rel-input:focus-visible { outline: none; border-color: var(--rel); box-shadow: 0 0 0 3px rgba(14, 124, 106, .25); }
.acessos-dono .rel-input:disabled { opacity: .7; }
`;

const NIVEIS: { id: NivelFin; nome: string; dica: string }[] = [
  { id: "receber", nome: "Só recebimentos", dica: "Atendimento, Kanban, contas a receber (consulta) e conferência de vendas. Não vê saldo, extrato, contas a pagar nem DRE." },
  { id: "financeiro", nome: "Completo", dica: "Vê e mexe em todo o financeiro, como a Milena." },
];
interface Form { nome: string; email: string; senha: string; senhaFin: string; mods: Modulo[]; gestor: boolean; nivel: NivelFin | "" }
const VAZIO: Form = { nome: "", email: "", senha: "", senhaFin: "", mods: [], gestor: false, nivel: "" };
const em = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** semTitulo: dentro do Financeiro - STFV, que já mostra o título da página. */
export default function AcessosDono({ semTitulo = false }: { semTitulo?: boolean }) {
  const { currentUser } = useQsAuth();
  const [pessoas, setPessoas] = useState<SdrUser[] | null>(null);
  /** null = sem o login do dono no financeiro. */
  const [membros, setMembros] = useState<MembroFin[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [feito, setFeito] = useState<string | null>(null);
  const [busca, setBusca] = useState("");
  const [editando, setEditando] = useState<SdrUser | "novo" | null>(null);
  const [f, setF] = useState<Form>(VAZIO);
  const [erroForm, setErroForm] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  const carregarFin = useCallback(async () => {
    try { setMembros((await papelNoFin()) === "dono" ? await listarMembros() : null); } catch (e) { setMembros(null); setErro(msg(e)); }
  }, []);
  const carregar = useCallback(async () => {
    const { data, error } = await supabase.from("qs_users").select("*").order("name");
    if (error) setErro(error.message);
    setPessoas((data as SdrUser[]) ?? []);
  }, []);
  useEffect(() => { void carregar(); void carregarFin(); }, [carregar, carregarFin]);

  const membroDe = (email: string | null | undefined) => membros?.find((m) => em(m.email) === em(email));
  const lista = useMemo(() => (pessoas ?? []).filter((p) => !busca || `${p.name} ${p.email}`.toLowerCase().includes(busca.trim().toLowerCase())), [pessoas, busca]);
  const pessoa = editando && editando !== "novo" ? editando : null;
  const ehAdmin = pessoa?.role === "admin";
  const querFin = f.mods.includes("financeiro");
  const atualFin = pessoa ? membroDe(pessoa.email) : undefined;
  const ehDonoFin = atualFin?.papel === "dono";

  function abrir(p: SdrUser | "novo") {
    setErroForm(null); setFeito(null);
    if (p === "novo") setF(VAZIO);
    else {
      const { mods, gestor } = modulosDaPessoa(p);
      const m = membroDe(p.email);
      const comFin: Modulo[] = p.role === "admin" ? (m ? ["financeiro"] : []) : m && !mods.includes("financeiro") ? [...mods, "financeiro"] : mods;
      setF({ ...VAZIO, nome: p.name, email: p.email, mods: comFin, gestor, nivel: m && m.papel !== "dono" ? m.papel : "" });
    }
    setEditando(p);
  }
  const marcar = (m: Modulo) => setF((x) => ({ ...x, mods: x.mods.includes(m) ? x.mods.filter((y) => y !== m) : [...x.mods, m] }));

  async function salvar() {
    setErroForm(null);
    const novo = editando === "novo";
    if (!f.nome.trim()) return setErroForm("Coloque o nome.");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim())) return setErroForm("E-mail inválido.");
    if (novo && f.senha.length < 10) return setErroForm("A senha precisa de pelo menos 10 caracteres.");
    if (!novo && f.senha && f.senha.length < 10) return setErroForm("A nova senha do QS precisa de pelo menos 10 caracteres.");
    const papel = ehAdmin ? null : papelDosModulos(f.mods, f.gestor);
    if (papel && "erro" in papel) return setErroForm(papel.erro);
    const mexeFin = !ehDonoFin && (querFin || !!atualFin);
    if (querFin && !ehDonoFin && !membros) return setErroForm("Para liberar o Financeiro, entre com o seu login do financeiro (quadro no topo desta tela).");
    if (querFin && !ehDonoFin && !f.nivel) return setErroForm("Escolha o nível do Financeiro: só recebimentos ou completo.");
    if (querFin && !ehDonoFin && !novo && !atualFin && f.senhaFin.length < 10) return setErroForm("Defina a senha provisória do financeiro (mínimo de 10 caracteres).");
    if (!novo && f.senhaFin && f.senhaFin.length < 10) return setErroForm("A senha do financeiro precisa de pelo menos 10 caracteres.");

    setSalvando(true);
    let qsOk = false;
    try {
      if (novo) {
        const r = await createQsAuthUser({ name: f.nome.trim(), email: em(f.email), password: f.senha, ...(papel as { role: SdrUser["role"]; setores: SdrUser["setores"] }) } as Parameters<typeof createQsAuthUser>[0]);
        if (!r.success) throw new Error(/already|registered|exists/i.test(r.error ?? "") ? "Já existe um usuário com este e-mail. Feche e edite o acesso dele na lista." : r.error ?? "Não consegui criar o usuário.");
      } else if (pessoa) {
        const antes = modulosDaPessoa(pessoa);
        const igual = antes.gestor === f.gestor && [...antes.mods].sort().join() === [...f.mods].sort().join();
        const r = await updateQsAuthUser({
          id: pessoa.id, ...(f.nome.trim() !== pessoa.name ? { name: f.nome.trim() } : {}),
          ...(papel && !igual && !("erro" in papel) ? { role: papel.role, setores: papel.setores } : {}), ...(f.senha ? { password: f.senha } : {}),
        });
        if (!r.success) throw new Error(r.error ?? "Não consegui salvar.");
      }
      qsOk = true;
      if (mexeFin && membros) {
        if (querFin) await concederFin({ email: em(f.email), nome: f.nome.trim(), papel: f.nivel as NivelFin, senha: (novo ? f.senha : f.senhaFin) || undefined });
        else await removerFin(em(f.email));
      }
      setFeito(novo ? `Usuário criado. Passe a senha para ${f.nome.trim().split(" ")[0]} pessoalmente: ela não aparece de novo aqui.` : "Acesso salvo.");
      setEditando(null);
    } catch (e) {
      if (novo && qsOk) {
        // O QS já foi criado: fecha para não tentar criar de novo, e diz o que faltou.
        setEditando(null);
        setErro(`O usuário foi criado no QS, mas o Financeiro não foi liberado: ${msg(e)} Abra "Editar acesso" dele e tente de novo.`);
      } else setErroForm(qsOk ? `Salvei no QS, mas o Financeiro não mudou: ${msg(e)}` : msg(e));
    } finally { setSalvando(false); await Promise.all([carregar(), carregarFin()]); }
  }

  async function ativar(p: SdrUser, ativo: boolean) {
    const m = membroDe(p.email);
    if (!ativo && !confirm(`Desativar ${p.name}? A pessoa deixa de entrar no QS${m && m.papel !== "dono" ? " e perde o acesso ao Financeiro" : ""}.`)) return;
    setErro(null); setFeito(null);
    try {
      const r = await updateQsAuthUser({ id: p.id, is_active: ativo });
      if (!r.success) throw new Error(r.error ?? "Não consegui salvar.");
      if (!ativo && m && m.papel !== "dono") await removerFin(em(p.email));
      setFeito(ativo ? `${p.name} reativado(a) no QS.` : `${p.name} desativado(a).`);
    } catch (e) { setErro(msg(e)); }
    await Promise.all([carregar(), carregarFin()]);
  }

  const modulosTexto = (p: SdrUser) => {
    if (p.role === "admin") return ["Administrador (todos os módulos do QS)"];
    const { mods, gestor } = modulosDaPessoa(p);
    return [...mods.filter((m) => m !== "financeiro").map((m) => MODULOS.find((x) => x.id === m)!.nome), ...(mods.includes("financeiro") ? ["Financeiro (antigo)"] : []), ...(gestor ? ["Gestor(a)"] : [])];
  };

  return (
    <div className="acessos-dono space-y-4">
      <style>{CSS}</style>
      <div className="flex flex-wrap items-end gap-3">
        {!semTitulo && <div>
          <h2 className="text-lg font-bold" style={{ color: "var(--ink)" }}>Acessos por módulo</h2>
          <p className="text-[13px]" style={{ color: "var(--ink3)" }}>Crie usuário e senha e escolha o que cada pessoa abre. Esta tela só aparece para você.</p>
        </div>}
        <div className="ml-auto"><Botao variante="primario" onClick={() => abrir("novo")}>+ Novo usuário</Botao></div>
      </div>
      {erro && <Aviso tom="erro">{erro}</Aviso>}
      {feito && <Aviso tom="ok">{feito}</Aviso>}
      {membros === null && <EntrarFin onEntrou={() => { setErro(null); void carregarFin(); }} />}

      <div style={{ maxWidth: 320 }}><Entrada placeholder="Buscar por nome ou e-mail" value={busca} onChange={(e) => setBusca(e.target.value)} /></div>
      {pessoas === null ? <p style={{ color: "var(--ink3)" }}>Carregando…</p> : (
        <div className="rel-card" style={{ overflowX: "auto", background: "var(--card)", border: "1px solid var(--line)", borderRadius: 10 }}>
          <table style={{ width: "100%", fontSize: 13.5, borderCollapse: "collapse" }}>
            <thead><tr style={{ textAlign: "left", color: "var(--ink3)", fontSize: 12 }}>{["Pessoa", "Módulos no QS", "Financeiro - STFV", ""].map((t) => <th key={t} style={{ padding: "10px 12px", fontWeight: 600 }}>{t}</th>)}</tr></thead>
            <tbody>
              {lista.map((p) => {
                const m = membroDe(p.email);
                return (
                  <tr key={p.id} style={{ borderTop: "1px solid var(--line)", opacity: p.is_active ? 1 : 0.55 }}>
                    <td style={{ padding: "10px 12px" }}><b style={{ fontWeight: 600, color: "var(--ink)" }}>{p.name}</b>{!p.is_active && " · desativado"}<div style={{ color: "var(--ink3)", fontSize: 12.5 }}>{p.email}</div></td>
                    <td style={{ padding: "10px 12px" }}><span className="flex flex-wrap gap-1">{modulosTexto(p).map((t) => <Etiqueta key={t}>{t}</Etiqueta>)}</span></td>
                    <td style={{ padding: "10px 12px", color: "var(--ink2)" }}>{membros === null ? "—" : !m ? "Sem acesso" : m.papel === "dono" ? "Dono" : NIVEIS.find((n) => n.id === m.papel)?.nome}</td>
                    <td style={{ padding: "10px 12px", textAlign: "right", whiteSpace: "nowrap" }}>
                      <Botao variante="fantasma" onClick={() => abrir(p)}>Editar acesso</Botao>
                      {p.id !== currentUser?.id && <Botao variante="fantasma" onClick={() => void ativar(p, !p.is_active)}>{p.is_active ? "Desativar" : "Reativar"}</Botao>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {editando && (
        <Modal aberto titulo={editando === "novo" ? "Novo usuário" : `Acesso de ${pessoa!.name}`} onFechar={() => !salvando && setEditando(null)} largura={600}
          rodape={<><Botao variante="fantasma" disabled={salvando} onClick={() => setEditando(null)}>Cancelar</Botao>
            <Botao variante="primario" disabled={salvando} onClick={() => void salvar()}>{salvando ? "Salvando…" : editando === "novo" ? "Criar usuário" : "Salvar acesso"}</Botao></>}>
          <div style={{ display: "grid", gap: 14 }}>
            <Campo rotulo="Nome"><Entrada value={f.nome} autoComplete="off" onChange={(e) => setF({ ...f, nome: e.target.value })} /></Campo>
            <Campo rotulo="E-mail de login"><Entrada type="email" value={f.email} autoComplete="off" disabled={editando !== "novo"} onChange={(e) => setF({ ...f, email: e.target.value })} /></Campo>
            <CampoSenha rotulo={editando === "novo" ? "Senha provisória" : "Nova senha do QS (deixe em branco para manter)"} valor={f.senha} onMudar={(v) => setF({ ...f, senha: v })}
              dica={editando === "novo" ? "Mínimo de 10 caracteres. Se liberar o Financeiro, a mesma senha entra nos dois; a pessoa pode trocar cada uma depois." : undefined} />

            {ehAdmin ? (
              <div><p style={{ fontSize: 13, color: "var(--ink2)", margin: "0 0 8px" }}>Administrador já abre todos os módulos do QS. Aqui você decide só o Financeiro - STFV.</p>
                {ehDonoFin ? <p style={{ fontSize: 13 }}>Este é o dono do financeiro.</p> : <Opcao tipo="checkbox" marcado={querFin} onMudar={() => marcar("financeiro")} nome="Financeiro - STFV" dica="Escolha o nível abaixo." />}</div>
            ) : (
              <fieldset style={{ display: "grid", gap: 8, border: 0, padding: 0, margin: 0 }}>
                <legend style={{ fontSize: 13, fontWeight: 600, color: "var(--ink)", marginBottom: 6 }}>Módulos que a pessoa abre</legend>
                {MODULOS.map((m) => <Opcao key={m.id} tipo="checkbox" marcado={f.mods.includes(m.id)} onMudar={() => marcar(m.id)} nome={m.nome} dica={m.dica} />)}
                <div style={{ borderTop: "1px solid var(--line)", paddingTop: 8 }}>
                  <Opcao tipo="checkbox" marcado={f.gestor} onMudar={() => setF({ ...f, gestor: !f.gestor })} nome="Gestor(a) dos módulos marcados" dica="Vê o time todo e altera configurações desses módulos." />
                </div>
              </fieldset>
            )}

            {querFin && !ehDonoFin && (
              <fieldset style={{ display: "grid", gap: 8, border: "1px solid var(--line)", borderRadius: 10, padding: 12, margin: 0 }}>
                <legend style={{ fontSize: 13, fontWeight: 600, color: "var(--ink)", padding: "0 4px" }}>Nível no Financeiro - STFV</legend>
                {NIVEIS.map((n) => <Opcao key={n.id} tipo="radio" grupo="nivel-fin" marcado={f.nivel === n.id} onMudar={() => setF({ ...f, nivel: n.id })} nome={n.nome} dica={n.dica} />)}
                {editando !== "novo" && <CampoSenha rotulo={atualFin ? "Nova senha do financeiro (deixe em branco para manter)" : "Senha provisória do financeiro"} valor={f.senhaFin} onMudar={(v) => setF({ ...f, senhaFin: v })} />}
              </fieldset>
            )}
            {erroForm && <p role="alert" style={{ color: "var(--err-ink)", fontSize: 13, margin: 0 }}>{erroForm}</p>}
          </div>
        </Modal>
      )}
    </div>
  );
}

function Opcao({ tipo, grupo, marcado, onMudar, nome, dica }: { tipo: "checkbox" | "radio"; grupo?: string; marcado: boolean; onMudar: () => void; nome: string; dica: string }) {
  return (
    <label style={{ display: "flex", gap: 10, alignItems: "flex-start", cursor: "pointer" }}>
      <input type={tipo} name={grupo} checked={marcado} onChange={onMudar} style={{ marginTop: 3 }} />
      <span><span style={{ fontSize: 13.5, fontWeight: 600, color: "var(--ink)" }}>{nome}</span><span style={{ display: "block", fontSize: 12.5, color: "var(--ink3)" }}>{dica}</span></span>
    </label>
  );
}

function CampoSenha({ rotulo, dica, valor, onMudar }: { rotulo: string; dica?: string; valor: string; onMudar: (v: string) => void }) {
  const [ver, setVer] = useState(false);
  const [copiou, setCopiou] = useState(false);
  return (
    <Campo rotulo={rotulo} dica={dica}>
      <div className="flex gap-2">
        <Entrada type={ver ? "text" : "password"} autoComplete="new-password" value={valor} onChange={(e) => { setCopiou(false); onMudar(e.target.value); }} />
        <Botao type="button" onClick={() => setVer((v) => !v)}>{ver ? "Ocultar" : "Mostrar"}</Botao>
        <Botao type="button" onClick={() => { onMudar(gerarSenha()); setVer(true); setCopiou(false); }}>Gerar</Botao>
        <Botao type="button" disabled={!valor} onClick={() => { void navigator.clipboard.writeText(valor).then(() => setCopiou(true)); }}>{copiou ? "Copiada" : "Copiar"}</Botao>
      </div>
    </Campo>
  );
}

function EntrarFin({ onEntrou }: { onEntrou: () => void }) {
  const [email, setEmail] = useState("");
  const [senha, setSenha] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [indo, setIndo] = useState(false);
  async function entrar(e: FormEvent) {
    e.preventDefault(); setIndo(true); setErro(null);
    try {
      await entrarNoFin(email, senha);
      if ((await papelNoFin()) !== "dono") throw new Error("Este login não é o do dono do financeiro.");
      setSenha(""); onEntrou();
    } catch (x) { setErro(msg(x)); } finally { setIndo(false); }
  }
  return (
    <form onSubmit={entrar} style={{ border: "1px solid var(--line)", borderRadius: 10, padding: 14, background: "var(--card)", display: "grid", gap: 10 }}>
      <p style={{ margin: 0, fontSize: 13, color: "var(--ink2)" }}><b style={{ color: "var(--ink)" }}>Para liberar o Financeiro - STFV, entre com o seu login do financeiro.</b> Os outros módulos funcionam sem isso.</p>
      <div className="flex flex-wrap gap-2">
        <div style={{ flex: "1 1 220px" }}><Entrada type="email" aria-label="E-mail do financeiro" placeholder="E-mail do financeiro" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} /></div>
        <div style={{ flex: "1 1 180px" }}><Entrada type="password" aria-label="Senha do financeiro" placeholder="Senha do financeiro" autoComplete="current-password" value={senha} onChange={(e) => setSenha(e.target.value)} /></div>
        <Botao type="submit" disabled={indo || !email || !senha}>{indo ? "Entrando…" : "Entrar"}</Botao>
      </div>
      {erro && <p role="alert" style={{ color: "var(--err-ink)", fontSize: 13, margin: 0 }}>{erro}</p>}
    </form>
  );
}
