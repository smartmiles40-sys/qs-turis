// src/rel/disparos/ContatosRel.tsx
// -----------------------------------------------------------------------------
// CONTATOS E ETIQUETAS do disparo do Relacionamento (0408) — as "tags" do
// ManyChat em cima da ficha do cliente (rel_clientes):
//   • as etiquetas com quantos clientes têm cada uma (renomear/apagar: gestora);
//   • subir lista (Excel/CSV/colar): etiqueta e cria no QS quem não tem ficha;
//   • etiquetar todo mundo de um filtro (ex.: quem foi pro Japão → "japão");
//   • achar um cliente e mexer nas etiquetas dele.
// -----------------------------------------------------------------------------
import { useEffect, useState } from "react";
import { notifyError, notifySuccess } from "@/lib/qs/notify";
import { previa as pedirPrevia, type PublicoRel } from "@/lib/qs/disparos";
import { Aviso, Botao, Campo, Entrada, Modal, Vazio } from "@/rel/ui";
import {
  apagarEtiqueta, buscarClientes, etiquetarEmMassa, etiquetasDoCliente, lerArquivoDaLista, porEtiqueta, renomearEtiqueta, tirarEtiqueta,
} from "./oficialRel";
import { CampoEtiquetas, limparPublico, PublicoRelForm, useEtiquetas } from "./PublicoRel";

const erroDe = (e: unknown, padrao: string) => (e instanceof Error ? e.message : padrao);

function Importar({ existentes, onFechar, onFeito }: { existentes: { etiqueta: string; n: number }[]; onFechar: () => void; onFeito: () => void }) {
  const [planilha, setPlanilha] = useState("");
  const [etiquetas, setEtiquetas] = useState<string[]>([]);
  const [tirar, setTirar] = useState(false);
  const [criar, setCriar] = useState(true);
  const [arquivo, setArquivo] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const nLinhas = planilha.split(/\r?\n/).filter((l) => l.trim()).length;
  async function escolher(f: File | undefined) {
    if (!f) return;
    try { setPlanilha(await lerArquivoDaLista(f)); setArquivo(f.name); }
    catch (e) { notifyError(erroDe(e, "Não consegui ler o arquivo.")); }
  }
  async function ir() {
    if (!etiquetas.length && !tirar && !window.confirm("Nenhuma etiqueta no campo de baixo: só entra quem tiver etiqueta na própria linha. Continuar?")) return;
    setOcupado(true);
    try {
      const r = await etiquetarEmMassa({ planilha, etiquetas, tirar, criar_contatos: !tirar && criar });
      notifySuccess(`${r.clientes} contato(s) ${tirar ? "perderam" : "ganharam"} etiqueta${r.criados ? ` (${r.criados} novo(s) no QS)` : ""}.${r.sem_ficha ? ` ${r.sem_ficha} linha(s) ficaram de fora (sem ficha${criar && !tirar ? " e sem telefone" : ""}).` : ""}${r.linhas_invalidas ? ` ${r.linhas_invalidas} linha(s) ilegíveis ou sem etiqueta.` : ""}`);
      onFeito();
    } catch (e) { notifyError(erroDe(e, "Não importou.")); } finally { setOcupado(false); }
  }
  return (
    <Modal aberto titulo="Subir lista (Excel, CSV ou colar)" onFechar={onFechar} largura={640}
      rodape={<><span className="mr-auto text-[12.5px]" style={{ color: "var(--ink3)" }}>{nLinhas ? `${nLinhas} linha(s)` : ""}</span><Botao variante="fantasma" onClick={onFechar}>Cancelar</Botao><Botao variante="primario" disabled={ocupado || !planilha.trim()} onClick={() => void ir()}>{ocupado ? "Subindo…" : tirar ? "Tirar etiquetas" : "Subir lista"}</Botao></>}>
      <div className="space-y-3">
        <Campo rotulo="Arquivo da lista" dica="Excel (.xlsx) ou CSV exportado do Sheets/Excel. Colunas reconhecidas pelo cabeçalho: nome, telefone (ou celular/whatsapp), cpf, email, etiquetas.">
          <div className="flex items-center gap-2">
            <label className="rel-input inline-flex w-auto cursor-pointer items-center gap-2 text-[13px]">
              <input type="file" accept=".xlsx,.csv,.txt" className="hidden" onChange={(e) => { void escolher(e.target.files?.[0]); e.target.value = ""; }} />
              Escolher arquivo
            </label>
            <span className="truncate text-[12.5px]" style={{ color: "var(--ink3)" }}>{arquivo || "nenhum arquivo"}</span>
          </div>
        </Campo>
        <Campo rotulo="…ou cole as linhas" dica="Uma pessoa por linha. Sem cabeçalho: telefone/CPF/e-mail; etiquetas — ou nome; telefone; etiquetas.">
          <textarea className="rel-input min-h-[140px] font-mono text-[12.5px]" value={planilha} placeholder={"nome;telefone;etiquetas\nAna Souza;11999990001;vip\nBia;21988887777;"} onChange={(e) => { setPlanilha(e.target.value); setArquivo(""); }} />
        </Campo>
        <Campo rotulo="Etiqueta da lista (vai em todas as linhas)" dica="É por ela que você escolhe a lista no “Para quem” do disparo."><CampoEtiquetas valor={etiquetas} onChange={setEtiquetas} existentes={existentes} /></Campo>
        {!tirar && <label className="flex items-center gap-2 text-[13px]" style={{ color: "var(--ink)" }}><input type="checkbox" checked={criar} onChange={(e) => setCriar(e.target.checked)} /> Criar no QS quem ainda não está na base (precisa de telefone)</label>}
        <label className="flex items-center gap-2 text-[13px]" style={{ color: "var(--ink)" }}><input type="checkbox" checked={tirar} onChange={(e) => setTirar(e.target.checked)} /> Tirar a etiqueta em vez de pôr</label>
      </div>
    </Modal>
  );
}

function PorFiltro({ existentes, onFechar, onFeito }: { existentes: { etiqueta: string; n: number }[]; onFechar: () => void; onFeito: () => void }) {
  const [p, setP] = useState<PublicoRel>({});
  const [etiquetas, setEtiquetas] = useState<string[]>([]);
  const [n, setN] = useState<number | null>(null);
  const [ocupado, setOcupado] = useState(false);
  useEffect(() => {
    let vivo = true;
    const t = setTimeout(() => { void pedirPrevia("relacionamento", limparPublico(p)).then((r) => { if (vivo) setN(r.total + r.excluidos.reduce((s, x) => s + x.n, 0)); }).catch(() => { if (vivo) setN(null); }); }, 500);
    return () => { vivo = false; clearTimeout(t); };
  }, [p]);
  async function ir() {
    setOcupado(true);
    try { const r = await etiquetarEmMassa({ etiquetas, publico: limparPublico(p) }); notifySuccess(`${r.clientes} cliente(s) etiquetados.`); onFeito(); }
    catch (e) { notifyError(erroDe(e, "Não etiquetou.")); } finally { setOcupado(false); }
  }
  return (
    <Modal aberto titulo="Etiquetar todo mundo de um filtro" onFechar={onFechar} largura={760}
      rodape={<><span className="mr-auto text-[12.5px]" style={{ color: "var(--ink3)" }}>{n === null ? "Contando…" : `~${n} cliente(s) com telefone`}</span><Botao variante="fantasma" onClick={onFechar}>Cancelar</Botao><Botao variante="primario" disabled={ocupado || !etiquetas.length} onClick={() => void ir()}>{ocupado ? "Etiquetando…" : "Etiquetar"}</Botao></>}>
      <div className="space-y-4">
        <Campo rotulo="Etiqueta a pôr"><CampoEtiquetas valor={etiquetas} onChange={setEtiquetas} existentes={existentes} /></Campo>
        <PublicoRelForm p={p} set={setP} etiquetas={existentes} />
      </div>
    </Modal>
  );
}

function FichaEtiquetas({ existentes, onMudou }: { existentes: { etiqueta: string; n: number }[]; onMudou: () => void }) {
  const [termo, setTermo] = useState("");
  const [achados, setAchados] = useState<{ id: string; nome: string; telefone: string | null }[]>([]);
  const [cliente, setCliente] = useState<{ id: string; nome: string } | null>(null);
  const [tags, setTags] = useState<string[]>([]);
  useEffect(() => { const t = setTimeout(() => void buscarClientes(termo).then(setAchados).catch(() => setAchados([])), 300); return () => clearTimeout(t); }, [termo]);
  useEffect(() => { if (cliente) void etiquetasDoCliente(cliente.id).then(setTags); }, [cliente]);
  async function mudar(novas: string[]) {
    if (!cliente) return;
    try {
      for (const e of novas.filter((x) => !tags.includes(x))) await porEtiqueta(cliente.id, e);
      for (const e of tags.filter((x) => !novas.includes(x))) await tirarEtiqueta(cliente.id, e);
      setTags(novas); onMudou();
    } catch (e) { notifyError(erroDe(e, "Não salvou.")); }
  }
  return (
    <div className="rel-card space-y-3 p-4">
      <p className="text-[13.5px] font-semibold" style={{ color: "var(--ink)" }}>Etiquetas de um cliente</p>
      <Entrada value={termo} placeholder="Buscar por nome ou telefone…" onChange={(e) => setTermo(e.target.value)} />
      {achados.length > 0 && !cliente && (
        <ul className="max-h-[180px] overflow-y-auto rounded-lg border text-[13px]" style={{ borderColor: "var(--line)" }}>
          {achados.map((c) => <li key={c.id}><button type="button" className="rel-linha w-full px-3 py-1.5 text-left" style={{ color: "var(--ink)" }} onClick={() => { setCliente(c); setTermo(""); setAchados([]); }}>{c.nome}</button></li>)}
        </ul>
      )}
      {cliente && (
        <div className="space-y-2">
          <div className="flex items-center justify-between"><b className="text-[13.5px]" style={{ color: "var(--ink)" }}>{cliente.nome}</b><Botao variante="fantasma" onClick={() => setCliente(null)}>Trocar</Botao></div>
          <CampoEtiquetas valor={tags} onChange={(v) => void mudar(v)} existentes={existentes} />
        </div>
      )}
    </div>
  );
}

export default function ContatosRel({ ehGestor }: { ehGestor: boolean }) {
  const [versao, setVersao] = useState(0);
  const etiquetas = useEtiquetas(versao);
  const [modal, setModal] = useState<"" | "importar" | "filtro">("");
  const mudou = () => setVersao((v) => v + 1);

  async function renomear(de: string) {
    const para = window.prompt(`Novo nome pra etiqueta "${de}":`, de);
    if (!para || para.trim().toLowerCase() === de) return;
    try { const r = await renomearEtiqueta(de, para); notifySuccess(`${r.clientes} cliente(s) atualizados.`); mudou(); } catch (e) { notifyError(erroDe(e, "Não renomeou.")); }
  }
  async function apagar(e: string) {
    if (!window.confirm(`Tirar a etiqueta "${e}" de todos os clientes?`)) return;
    try { await apagarEtiqueta(e); mudou(); } catch (er) { notifyError(erroDe(er, "Não apagou.")); }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <Botao variante="primario" onClick={() => setModal("importar")}>Subir lista</Botao>
        <Botao onClick={() => setModal("filtro")}>Etiquetar por filtro</Botao>
      </div>
      <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
        <div className="rel-card p-4">
          <p className="mb-3 text-[13.5px] font-semibold" style={{ color: "var(--ink)" }}>Etiquetas ({etiquetas.length})</p>
          {!etiquetas.length ? (
            <Vazio titulo="Nenhuma etiqueta ainda" texto="Etiquete colando uma planilha, por filtro, num cliente, ou deixe os botões dos disparos etiquetarem sozinhos." />
          ) : (
            <ul className="divide-y" style={{ borderColor: "var(--line)" }}>
              {etiquetas.map((e) => (
                <li key={e.etiqueta} className="flex items-center gap-2 py-2">
                  <span className="rounded-full px-2.5 py-0.5 text-[12.5px] font-medium" style={{ background: "var(--rel-soft)", color: "var(--rel-ink)" }}>{e.etiqueta}</span>
                  <span className="mr-auto text-[12.5px] tabular-nums" style={{ color: "var(--ink3)" }}>{e.n} cliente(s)</span>
                  {ehGestor && <><Botao variante="fantasma" onClick={() => void renomear(e.etiqueta)}>Renomear</Botao><Botao variante="fantasma" onClick={() => void apagar(e.etiqueta)}>Apagar</Botao></>}
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="space-y-3">
          <FichaEtiquetas existentes={etiquetas} onMudou={mudou} />
          <Aviso tom="ok">No disparo, filtre por etiqueta (“com” ou “sem”). Nos botões do modelo, escolha a etiqueta que quem tocar ganha.</Aviso>
        </div>
      </div>
      {modal === "importar" && <Importar existentes={etiquetas} onFechar={() => setModal("")} onFeito={() => { setModal(""); mudou(); }} />}
      {modal === "filtro" && <PorFiltro existentes={etiquetas} onFechar={() => setModal("")} onFeito={() => { setModal(""); mudou(); }} />}
    </div>
  );
}
