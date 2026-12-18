// src/email/CaixaEmailPage.tsx
// -----------------------------------------------------------------------------
// CAIXA DE E-MAIL (18/12/2026): o e-mail da TurboCloud de cada pessoa dentro do QS,
// com cara de Gmail. Tela cheia em #email, aberta pelo item "Meu e-mail" do menu
// de qualquer área. Cada um vê só o próprio e-mail (RLS em qs_email_mensagens).
//   sem conta: cartão "Conectar meu e-mail"
//   com conta: pastas à esquerda, busca/Atualizar no topo, lista ou e-mail aberto no centro
// Servidor: api/email.js. Tabela: SQL 0541.
// -----------------------------------------------------------------------------
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  POR_PAGINA, apagar, buscarConta, conectar, contarNaoLidos, desconectar, listar, marcar, sincronizar,
  type Conta, type Corpo, type MensagemResumo, type Pasta,
} from "./api";
import ListaEmails from "./ListaEmails";
import LeitorEmail, { type AcaoResposta } from "./LeitorEmail";
import EscreverEmail, { type Rascunho } from "./EscreverEmail";
import { assuntoComPrefixo, citar, encaminhado, htmlParaTexto, listaEnderecos, semRepetir } from "./formatar";
import { voltarDoEmail } from "./entrada";

const PASTAS: { id: Pasta; rotulo: string }[] = [
  { id: "entrada", rotulo: "Entrada" },
  { id: "enviados", rotulo: "Enviados" },
  { id: "lixeira", rotulo: "Lixeira" },
];

function Aviso({ tipo, children }: { tipo: "erro" | "ok"; children: ReactNode }) {
  return (
    <div className="text-sm px-3 py-2 rounded-lg" style={tipo === "erro" ? { background: "var(--err-bg)", color: "var(--err-ink)" } : { background: "var(--ok-bg)", color: "var(--ink)" }}>
      {children}
    </div>
  );
}

// ── Sem conta: conectar ──────────────────────────────────────────────────────
function Conectar({ erroConta, onConectado }: { erroConta?: string; onConectado: (c: Conta) => void }) {
  const [email, setEmail] = useState("");
  const [senha, setSenha] = useState("");
  const [indo, setIndo] = useState(false);
  const [erro, setErro] = useState(erroConta ?? "");
  async function ir(e: FormEvent) {
    e.preventDefault();
    if (!email.trim() || !senha) { setErro("Preencha o e-mail e a senha."); return; }
    setIndo(true); setErro("");
    try { onConectado(await conectar(email.trim(), senha)); } catch (x) { setErro((x as Error).message); } finally { setIndo(false); }
  }
  const campo = "w-full px-3 py-2 rounded-lg border text-sm outline-none";
  const cor = { borderColor: "var(--line)", background: "var(--card2)", color: "var(--ink)" };
  return (
    <div className="flex-1 flex items-center justify-center p-6">
      <form onSubmit={ir} className="w-full max-w-sm rounded-2xl border p-6 space-y-3 shadow-sm" style={{ background: "var(--card)", borderColor: "var(--line)" }}>
        <h2 className="text-lg font-semibold" style={{ color: "var(--ink)" }}>Conectar meu e-mail</h2>
        <label className="block text-sm" style={{ color: "var(--ink2)" }}>
          E-mail
          <input className={campo} style={cor} type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="voce@empresa.com.br" />
        </label>
        <label className="block text-sm" style={{ color: "var(--ink2)" }}>
          Senha do e-mail
          <input className={campo} style={cor} type="password" autoComplete="current-password" value={senha} onChange={(e) => setSenha(e.target.value)} />
        </label>
        <p className="text-xs" style={{ color: "var(--ink3)" }}>
          É a senha do e-mail, não a do painel da TurboCloud; fica guardada no cofre do QS.
        </p>
        {erro ? <Aviso tipo="erro">{erro}</Aviso> : null}
        <button type="submit" disabled={indo} className="w-full py-2 rounded-lg text-sm font-bold text-white disabled:opacity-60" style={{ background: "rgb(var(--marca-rgb))" }}>
          {indo ? "Conectando…" : "Conectar"}
        </button>
      </form>
    </div>
  );
}

// ── Página ───────────────────────────────────────────────────────────────────
export default function CaixaEmailPage({ embutida = false }: { embutida?: boolean }) {
  const [conta, setConta] = useState<Conta | null | undefined>(undefined);
  const [erroGeral, setErroGeral] = useState("");
  const [pasta, setPasta] = useState<Pasta>("entrada");
  const [busca, setBusca] = useState("");
  const [buscaAplicada, setBuscaAplicada] = useState("");
  const [itens, setItens] = useState<MensagemResumo[]>([]);
  const [pagina, setPagina] = useState(0);
  const [temMais, setTemMais] = useState(false);
  const [carregando, setCarregando] = useState(false);
  const [aberto, setAberto] = useState<MensagemResumo | null>(null);
  const [naoLidos, setNaoLidos] = useState(0);
  const [rascunho, setRascunho] = useState<Rascunho | null>(null);
  const [sincronizando, setSincronizando] = useState(false);
  const [aviso, setAviso] = useState("");
  const [menuConta, setMenuConta] = useState(false);
  const pedido = useRef(0);

  // Conta conectada?
  useEffect(() => {
    buscarConta().then(setConta).catch((e: Error) => { setErroGeral(e.message); setConta(null); });
  }, []);

  const carregar = useCallback(async (p: Pasta, b: string, pag: number) => {
    const meu = ++pedido.current;
    setCarregando(true); setErroGeral("");
    try {
      const lista = await listar(p, b, pag);
      if (meu !== pedido.current) return;
      setItens((atual) => (pag === 0 ? lista : [...atual, ...lista]));
      setTemMais(lista.length === POR_PAGINA);
      setPagina(pag);
    } catch (e) {
      if (meu === pedido.current) setErroGeral((e as Error).message);
    } finally {
      if (meu === pedido.current) setCarregando(false);
    }
    contarNaoLidos().then(setNaoLidos).catch(() => undefined);
  }, []);

  const atualizar = useCallback(async () => {
    setSincronizando(true); setAviso("");
    try {
      const r = await sincronizar();
      if (r.novos > 0) setAviso(r.novos === 1 ? "1 e-mail novo." : `${r.novos} e-mails novos.`);
    } catch (e) {
      setErroGeral((e as Error).message);
    } finally {
      setSincronizando(false);
    }
  }, []);

  // Com conta: sincroniza ao abrir e carrega a lista.
  const temConta = !!conta;
  useEffect(() => {
    if (!temConta) return;
    void carregar(pasta, buscaAplicada, 0);
  }, [temConta, pasta, buscaAplicada, carregar]);
  useEffect(() => {
    if (!temConta) return;
    void atualizar().then(() => carregar(pasta, buscaAplicada, 0));
    // só ao conectar/abrir a tela
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [temConta]);

  async function abrir(m: MensagemResumo) {
    setAberto(m);
    if (!m.lido) {
      setItens((l) => l.map((x) => (x.id === m.id ? { ...x, lido: true } : x)));
      if (m.pasta === "entrada") setNaoLidos((n) => Math.max(0, n - 1));
      marcar([m.id], true).catch(() => undefined);
    }
  }

  async function apagarAberto() {
    if (!aberto) return;
    if (!window.confirm("Mover este e-mail para a Lixeira?")) return;
    try {
      await apagar([aberto.id]);
      setItens((l) => l.filter((x) => x.id !== aberto.id));
      setAberto(null);
      setAviso("E-mail movido para a Lixeira.");
    } catch (e) {
      setErroGeral((e as Error).message);
    }
  }

  function responder(tipo: AcaoResposta, corpo: Corpo) {
    if (!aberto || !conta) return;
    const m = aberto;
    const textoOriginal = corpo.corpo_texto?.trim() ? corpo.corpo_texto : corpo.corpo_html ? htmlParaTexto(corpo.corpo_html) : "";
    const nome = m.de_nome?.trim() || m.de_email || "";
    if (tipo === "encaminhar") {
      setRascunho({
        para: "", cc: "", assunto: assuntoComPrefixo("Enc", m.assunto),
        texto: encaminhado(textoOriginal, {
          de: m.de_nome ? `${m.de_nome} <${m.de_email ?? ""}>` : m.de_email ?? "",
          data: m.data, assunto: m.assunto ?? "", para: listaEnderecos(m.para),
        }),
      });
      return;
    }
    // Na pasta Enviados, "responder" vai para quem recebeu.
    const meu = conta.email;
    const destino = m.pasta === "enviados" ? (m.para ?? []).map((e) => e.email) : [m.de_email ?? ""];
    const para = semRepetir(destino, m.pasta === "enviados" ? [] : [meu]);
    const cc = tipo === "todos"
      ? semRepetir([...(m.pasta === "enviados" ? [] : (m.para ?? []).map((e) => e.email)), ...(m.cc ?? []).map((e) => e.email)], [meu, ...para])
      : [];
    setRascunho({
      para: (para.length ? para : destino).join(", "), cc: cc.join(", "),
      assunto: assuntoComPrefixo("Re", m.assunto),
      texto: citar(textoOriginal, m.data, nome),
      responder_a: m.id,
    });
  }

  async function sair() {
    setMenuConta(false);
    if (!window.confirm("Desconectar este e-mail do QS? Os e-mails baixados somem daqui.")) return;
    try { await desconectar(); setConta(null); setItens([]); setAberto(null); } catch (e) { setErroGeral((e as Error).message); }
  }

  const trocarPasta = (p: Pasta) => { setPasta(p); setAberto(null); setItens([]); };

  // ── Desenho ────────────────────────────────────────────────────────────────
  return (
    <div className={embutida ? "qs-email-app flex flex-col" : "h-screen flex flex-col"} style={{ background: "var(--bg)", color: "var(--ink)" }}>
      {/* Topo */}
      <header className="flex items-center gap-3 px-4 py-2 border-b" style={{ borderColor: "var(--line)", background: "var(--card)" }}>
        {!embutida && <button type="button" onClick={voltarDoEmail} className="px-3 py-1.5 rounded-lg text-sm border" style={{ borderColor: "var(--line)", color: "var(--ink2)" }}>← Voltar ao QS</button>}
        <span className="font-semibold">E-mail</span>
        {conta ? (
          <>
            <form className="flex-1 max-w-xl" onSubmit={(e) => { e.preventDefault(); setAberto(null); setBuscaAplicada(busca.trim()); }}>
              <input
                type="search" value={busca} placeholder="Pesquisar e-mail"
                onChange={(e) => { setBusca(e.target.value); if (!e.target.value) { setBuscaAplicada(""); } }}
                className="w-full px-4 py-2 rounded-full text-sm outline-none border"
                style={{ background: "var(--card2)", borderColor: "var(--line)", color: "var(--ink)" }}
              />
            </form>
            <button
              type="button" disabled={sincronizando}
              onClick={() => void atualizar().then(() => carregar(pasta, buscaAplicada, 0))}
              className="px-3 py-1.5 rounded-lg text-sm border disabled:opacity-60" style={{ borderColor: "var(--line)", color: "var(--ink2)" }}
            >
              {sincronizando ? "Atualizando…" : "↻ Atualizar"}
            </button>
            <div className="relative ml-auto">
              <button type="button" onClick={() => setMenuConta((v) => !v)} className="text-sm px-3 py-1.5 rounded-lg" style={{ color: "var(--ink2)" }} title={conta.ultimo_sync ? `Última sincronização: ${new Date(conta.ultimo_sync).toLocaleString("pt-BR")}` : undefined}>
                {conta.email} ▾
              </button>
              {menuConta ? (
                <div className="absolute right-0 mt-1 z-20 rounded-lg border shadow-lg py-1 min-w-[160px]" style={{ background: "var(--card)", borderColor: "var(--line)" }}>
                  <button type="button" onClick={() => void sair()} className="w-full text-left px-3 py-2 text-sm hover:brightness-95" style={{ color: "var(--red)" }}>Desconectar</button>
                </div>
              ) : null}
            </div>
          </>
        ) : null}
      </header>

      {conta === undefined ? (
        <div className="flex-1 flex items-center justify-center text-sm" style={{ color: "var(--ink3)" }}>{erroGeral || "Carregando…"}</div>
      ) : !conta ? (
        <div className="flex-1 flex flex-col">
          {erroGeral ? <div className="p-4"><Aviso tipo="erro">{erroGeral}</Aviso></div> : null}
          <Conectar onConectado={(c) => { setConta(c); setErroGeral(""); }} />
        </div>
      ) : (
        <div className="flex-1 min-h-0 flex">
          {/* Coluna das pastas */}
          <aside className="w-56 shrink-0 p-3 space-y-1">
            <button
              type="button"
              onClick={() => setRascunho({ para: "", cc: "", assunto: "", texto: "" })}
              className="w-full mb-3 px-5 py-3 rounded-2xl text-sm font-bold text-white shadow-sm text-left"
              style={{ background: "rgb(var(--marca-rgb))" }}
            >
              ✎ Escrever
            </button>
            {PASTAS.map((p) => {
              const ativa = p.id === pasta;
              return (
                <button
                  key={p.id} type="button" onClick={() => trocarPasta(p.id)}
                  className={`w-full flex items-center px-4 py-1.5 rounded-full text-sm ${ativa ? "font-bold" : ""}`}
                  style={{ background: ativa ? "var(--accent-soft)" : "transparent", color: "var(--ink)" }}
                >
                  <span className="flex-1 text-left">{p.rotulo}</span>
                  {p.id === "entrada" && naoLidos > 0 ? <span className="text-xs font-bold">{naoLidos}</span> : null}
                </button>
              );
            })}
            {conta.status === "erro" ? (
              <div className="mt-4"><Aviso tipo="erro">O e-mail parou de sincronizar{conta.erro ? `: ${conta.erro}` : "."} Se a senha mudou, desconecte e conecte de novo.</Aviso></div>
            ) : null}
          </aside>

          {/* Centro */}
          <main className="flex-1 min-w-0 flex flex-col rounded-tl-2xl border-l border-t overflow-hidden" style={{ background: "var(--card)", borderColor: "var(--line)" }}>
            {erroGeral || aviso ? (
              <div className="p-3 flex items-center gap-2">
                <div className="flex-1">{erroGeral ? <Aviso tipo="erro">{erroGeral}</Aviso> : <Aviso tipo="ok">{aviso}</Aviso>}</div>
                <button type="button" className="text-sm px-2" style={{ color: "var(--ink3)" }} onClick={() => { setErroGeral(""); setAviso(""); }}>✕</button>
              </div>
            ) : null}
            <div className="flex-1 min-h-0 overflow-auto">
              {aberto ? (
                <LeitorEmail msg={aberto} onVoltar={() => setAberto(null)} onResponder={responder} onApagar={() => void apagarAberto()} />
              ) : (
                <ListaEmails
                  itens={itens} pasta={pasta} carregando={carregando} temMais={temMais}
                  onAbrir={(m) => void abrir(m)} onMais={() => void carregar(pasta, buscaAplicada, pagina + 1)}
                />
              )}
            </div>
          </main>
        </div>
      )}

      {rascunho ? (
        <EscreverEmail
          key={JSON.stringify(rascunho)}
          inicial={rascunho}
          onFechar={() => setRascunho(null)}
          onEnviado={() => {
            setRascunho(null); setAviso("E-mail enviado.");
            if (pasta === "enviados") void carregar(pasta, buscaAplicada, 0);
          }}
        />
      ) : null}
    </div>
  );
}
