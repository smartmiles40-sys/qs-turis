// src/components/sdr/iaAtendimento/Regras.tsx
// Regras gerais + método SPIN/BANT + modelos. {SDR} vira o nome do SDR.
//
// Rodada 2 (30/11): "seja fácil para qualquer pessoa fazer as alterações
// (cargos de supervisão)". Por isso:
//  • o texto aparece em BLOCOS pelos títulos que ele já tem (OBJETIVO, O QUE
//    NUNCA FAZER...), cada um com o seu campo — ninguém precisa rolar um textão;
//  • HISTÓRICO: toda mudança (daqui, da voz de cada SDR e das observações de
//    destino) fica com quem mudou e quando, e "Desfazer" volta ao que era.
//    Mexer deixa de ser arriscado: errou, desfaz.
import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { notifyError, notifySuccess } from "@/lib/qs/notify";
import { confirmar } from "@/lib/qs/confirmar";
import { ESTILO, quando, type Config, type Mudanca } from "./dados";

const MODELOS = ["gpt-5-mini", "gpt-5", "gpt-4.1-mini", "gpt-4.1", "gpt-4o-mini"];

// Título em CAIXA ALTA sozinho na linha = começo de bloco.
const TITULO = /^[A-ZÁÉÍÓÚÂÊÔÃÕÇ0-9 /+()–-]{4,60}$/;

interface Bloco { titulo: string; texto: string }

function emBlocos(t: string): Bloco[] {
  const blocos: Bloco[] = [{ titulo: "", texto: "" }];
  for (const linha of String(t || "").split("\n")) {
    if (TITULO.test(linha.trim()) && /[A-Z]/.test(linha)) blocos.push({ titulo: linha.trim(), texto: "" });
    else blocos[blocos.length - 1].texto += (blocos[blocos.length - 1].texto ? "\n" : "") + linha;
  }
  return blocos.map((b) => ({ ...b, texto: b.texto.replace(/^\n+|\n+$/g, "") })).filter((b, i) => i > 0 || b.texto);
}
const deBlocos = (bs: Bloco[]) => bs.map((b) => (b.titulo ? `${b.titulo}\n${b.texto}` : b.texto)).join("\n\n");

const AJUDA: Record<string, string> = {
  "": "Quem ela é e com quem fala.",
  OBJETIVO: "O que ela tenta conseguir na conversa.",
  "O QUE NUNCA FAZER": "Limites. Uma linha começando com “- ” por regra.",
  "COMO ESCREVER": "Tom, tamanho das mensagens, perguntas.",
};

function EditorEmBlocos({ valor, onChange }: { valor: string; onChange: (v: string) => void }) {
  const blocos = useMemo(() => emBlocos(valor), [valor]);
  const mudar = (i: number, texto: string) => onChange(deBlocos(blocos.map((b, j) => (j === i ? { ...b, texto } : b))));
  return (
    <div className="space-y-2">
      {blocos.map((b, i) => (
        <label key={i} className="block space-y-1">
          <span className="flex items-baseline gap-2 text-xs">
            <span className="font-semibold" style={{ color: "var(--ink, #111)" }}>{b.titulo ? b.titulo.charAt(0) + b.titulo.slice(1).toLowerCase() : "Apresentação"}</span>
            {AJUDA[b.titulo] && <span style={ESTILO.fraco}>{AJUDA[b.titulo]}</span>}
          </span>
          <textarea value={b.texto} onChange={(e) => mudar(i, e.target.value)} rows={Math.min(14, Math.max(3, b.texto.split("\n").length + 1))}
            className="w-full rounded-lg border px-2 py-1.5 text-[13px] leading-relaxed" style={ESTILO.campo} />
        </label>
      ))}
    </div>
  );
}

function Historico({ aoDesfazer }: { aoDesfazer: () => void }) {
  const [itens, setItens] = useState<Mudanca[]>([]);
  const [nomes, setNomes] = useState<Record<string, string>>({});
  const [aberto, setAberto] = useState<number | null>(null);

  const carregar = useCallback(async () => {
    const { data, error } = await supabase.from("ia_atend_historico").select("*").order("em", { ascending: false }).limit(60);
    if (error) { notifyError(error.message); return; }
    const l = (data ?? []) as Mudanca[];
    setItens(l);
    const ids = [...new Set(l.map((m) => m.por).filter(Boolean))] as string[];
    if (ids.length) {
      const { data: us } = await supabase.from("qs_users").select("id, name").in("id", ids);
      setNomes(Object.fromEntries((us ?? []).map((u: { id: string; name: string }) => [u.id, u.name.split(" ")[0]])));
    }
  }, []);
  useEffect(() => { void carregar(); }, [carregar]);

  const desfazer = async (m: Mudanca) => {
    if (!(await confirmar({ titulo: "Desfazer esta mudança?", mensagem: `“${m.rotulo}” volta a ser como era antes de ${quando(m.em)}. A volta também fica no histórico.`, confirmarLabel: "Desfazer", recusarLabel: "Cancelar" }))) return;
    const { error } = await supabase.rpc("ia_atend_desfazer", { p_id: m.id });
    if (error) { notifyError(error.message); return; }
    notifySuccess("Desfeito. Vale na próxima resposta da IA.");
    await carregar();
    aoDesfazer();
  };

  return (
    <section className="space-y-2 rounded-xl p-3" style={ESTILO.card}>
      <div>
        <div className="text-sm font-semibold">Histórico de mudanças</div>
        <p className="text-xs" style={ESTILO.fraco}>Tudo que mudou nas regras, no jeito de escrever de cada SDR e nas observações dos destinos. Não gostou? Desfaz.</p>
      </div>
      {!itens.length && <p className="text-xs" style={ESTILO.fraco}>Nenhuma mudança ainda.</p>}
      <ul className="divide-y text-xs" style={{ borderColor: "var(--line, #e5e7eb)" }}>
        {itens.map((m) => (
          <li key={m.id} className="py-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span style={ESTILO.fraco}>{quando(m.em)}</span>
              <span className="font-medium">{m.rotulo}</span>
              <span style={ESTILO.fraco}>por {m.por ? nomes[m.por] ?? "alguém" : "automático"}</span>
              <span className="ml-auto flex gap-3">
                <button type="button" className="underline" onClick={() => setAberto(aberto === m.id ? null : m.id)}>{aberto === m.id ? "fechar" : "ver"}</button>
                <button type="button" className="font-semibold underline" style={{ color: "var(--blue, #2563EB)" }} onClick={() => void desfazer(m)}>Desfazer</button>
              </span>
            </div>
            {aberto === m.id && (
              <div className="mt-1 grid gap-2 md:grid-cols-2">
                <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded p-2 font-sans text-[11.5px]" style={{ background: "var(--err-bg, #FEE2E2)", color: "var(--ink2, #374151)" }}><b>Antes</b>{"\n"}{m.antes || "(vazio)"}</pre>
                <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded p-2 font-sans text-[11.5px]" style={{ background: "var(--ok-bg, #DCFCE7)", color: "var(--ink2, #374151)" }}><b>Depois</b>{"\n"}{m.depois || "(vazio)"}</pre>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

export default function Regras() {
  const [cfg, setCfg] = useState<Config | null>(null);
  const [ed, setEd] = useState<Config | null>(null);
  const [chaveHist, setChaveHist] = useState(0);
  const [avancado, setAvancado] = useState(false);

  const carregar = useCallback(async () => {
    const { data, error } = await supabase.from("ia_atend_config").select("*").eq("id", 1).maybeSingle();
    if (error) { notifyError(error.message); return; }
    setCfg(data as Config | null);
    setEd(data as Config | null);
  }, []);
  useEffect(() => { void carregar(); }, [carregar]);

  if (!ed || !cfg) return <p className="text-sm" style={ESTILO.fraco}>Carregando…</p>;
  const mudou = JSON.stringify(ed) !== JSON.stringify(cfg);

  const salvar = async () => {
    const { data: u } = await supabase.auth.getUser();
    const { error } = await supabase.from("ia_atend_config").update({
      modelo: ed.modelo.trim(), modelo_revisor: ed.modelo_revisor.trim(), regras_base: ed.regras_base, metodo: ed.metodo,
      revisor_ligado: ed.revisor_ligado, atualizado_em: new Date().toISOString(), atualizado_por: u.user?.id ?? null,
    }).eq("id", 1);
    if (error) { notifyError(error.message); return; }
    notifySuccess("Regras salvas — valem na próxima resposta. Teste no Simulador.");
    await carregar();
    setChaveHist((k) => k + 1);
  };

  return (
    <div className="space-y-3">
      <p className="rounded-lg px-3 py-2 text-xs" style={{ background: "var(--accent-soft, #EEF2FF)", color: "var(--ink2, #374151)" }}>
        Escreva como se estivesse explicando pra uma SDR nova. <code>{"{SDR}"}</code> vira o nome de quem a IA está imitando.
        Depois de salvar, teste no <b>Simulador</b>. Se piorar, é só clicar em <b>Desfazer</b> no histórico lá embaixo.
      </p>

      {mudou && (
        <div className="sticky top-0 z-10 flex items-center justify-end gap-2 rounded-lg p-2" style={{ ...ESTILO.card, boxShadow: "0 4px 12px rgba(0,0,0,.08)" }}>
          <span className="mr-auto text-xs font-medium" style={{ color: "var(--warn-ink, #92400E)" }}>Você tem mudanças não salvas.</span>
          <button type="button" onClick={() => setEd(cfg)} className="rounded-lg border px-3 py-1.5 text-sm" style={ESTILO.campo}>Descartar</button>
          <button type="button" onClick={() => void salvar()} className="rounded-lg px-3 py-1.5 text-sm font-semibold text-white" style={{ background: "var(--green, #12A18A)" }}>Salvar regras</button>
        </div>
      )}

      <div className="grid gap-3 lg:grid-cols-2">
        <div className="space-y-2 rounded-xl p-3" style={ESTILO.card}>
          <div className="text-sm font-semibold">Regras gerais</div>
          <EditorEmBlocos valor={ed.regras_base} onChange={(v) => setEd({ ...ed, regras_base: v })} />
        </div>
        <div className="space-y-2 rounded-xl p-3" style={ESTILO.card}>
          <div className="text-sm font-semibold">Método SPIN + BANT</div>
          <p className="text-xs" style={ESTILO.fraco}>Como ela conduz a conversa e quando oferece a reunião.</p>
          <EditorEmBlocos valor={ed.metodo} onChange={(v) => setEd({ ...ed, metodo: v })} />
        </div>
      </div>

      <div className="rounded-xl p-3 text-xs" style={ESTILO.card}>
        <button type="button" className="font-semibold underline" onClick={() => setAvancado((a) => !a)}>{avancado ? "▾" : "▸"} Ajustes avançados (modelo da OpenAI e revisor)</button>
        {avancado && (
          <div className="mt-2 flex flex-wrap items-end gap-3">
            <label style={ESTILO.medio}>Modelo do atendimento
              <input list="ia-modelos" value={ed.modelo} onChange={(e) => setEd({ ...ed, modelo: e.target.value })} className="mt-1 block rounded-lg border px-2 py-1.5 text-sm" style={ESTILO.campo} />
            </label>
            <label style={ESTILO.medio}>Modelo do revisor / voz
              <input list="ia-modelos" value={ed.modelo_revisor} onChange={(e) => setEd({ ...ed, modelo_revisor: e.target.value })} className="mt-1 block rounded-lg border px-2 py-1.5 text-sm" style={ESTILO.campo} />
            </label>
            <datalist id="ia-modelos">{MODELOS.map((m) => <option key={m} value={m} />)}</datalist>
            <label className="flex items-center gap-1.5 pb-2" style={ESTILO.medio}>
              <input type="checkbox" checked={ed.revisor_ligado} onChange={(e) => setEd({ ...ed, revisor_ligado: e.target.checked })} />
              revisor diário ligado (propõe lições às 6h)
            </label>
            <span className="ml-auto pb-2" style={ESTILO.fraco}>Última mudança {quando(cfg.atualizado_em)}</span>
          </div>
        )}
      </div>

      <Historico key={chaveHist} aoDesfazer={() => void carregar()} />
    </div>
  );
}
