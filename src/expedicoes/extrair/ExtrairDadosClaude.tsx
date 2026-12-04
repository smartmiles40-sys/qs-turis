// src/expedicoes/extrair/ExtrairDadosClaude.tsx
// Botão "Extrair p/ Claude" (porte do 565d5fd do app antigo — components/extrair).
// Monta o dossiê (roteiro, voos, passeios, hospedagem/rooming, vouchers, documentos
// por passageiro) pra colar na Claude e fazer o double check. Saídas: copiar o texto,
// baixar o .md, ou um ZIP montado no navegador com o texto + os arquivos em pastas
// (cada arquivo baixa por link assinado do Storage; nada passa por função da Vercel).
// Só leitura — qualquer perfil com acesso às Expedições (inclusive Relacionamento).
import { useState, type ReactNode } from "react";
import { Botao } from "@/rel/ui";
import { useExp } from "../contexto";
import { Gaveta } from "../ui";
import { linksEmLote } from "../drive/arquivos";
import { carregarDossie } from "./carregar";
import type { DossieClaude } from "./dossie";
import { montarZip, type EntradaZip } from "./zip";

function baixarBlob(blob: Blob, nome: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = nome;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
const mb = (b: number) => `${(b / 1024 / 1024).toFixed(1)} MB`;

export default function ExtrairDadosClaude({ expedicaoId, passageiroId, gatilho }: {
  expedicaoId: string;
  passageiroId?: string | null;
  /** Botão próprio (ex.: o Btn do cabeçalho do cockpit). Padrão: Botao secundário. */
  gatilho?: (abrir: () => void) => ReactNode;
}) {
  const { avisar } = useExp();
  const [aberto, setAberto] = useState(false);
  const [dossie, setDossie] = useState<DossieClaude | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [copiado, setCopiado] = useState(false);
  const [comPessoais, setComPessoais] = useState(true);
  const [zipando, setZipando] = useState<{ feitos: number; total: number } | null>(null);

  async function abrir() {
    setAberto(true);
    setDossie(null);
    setErro(null);
    setCopiado(false);
    try {
      const d = await carregarDossie(expedicaoId, passageiroId ?? null);
      if (!d) setErro("Expedição/passageiro não encontrado.");
      else setDossie(d);
    } catch (e) { setErro(e instanceof Error ? e.message : "Falha ao montar os dados."); }
  }

  const pessoais = new Set(dossie?.idsPessoais ?? []);
  const arquivosZip = dossie ? (comPessoais ? dossie.arquivos : dossie.arquivos.filter((a) => !pessoais.has(a.id))) : [];
  const tamanhoZip = arquivosZip.reduce((s, a) => s + (a.tamanho ?? 0), 0);

  async function copiar() {
    if (!dossie) return;
    try {
      await navigator.clipboard.writeText(dossie.markdown);
      setCopiado(true);
      avisar("Texto copiado — é só colar na Claude");
      setTimeout(() => setCopiado(false), 2500);
    } catch { avisar("Não consegui copiar; use “Baixar texto”", "erro"); }
  }

  async function baixarZip() {
    if (!dossie) return;
    const enc = new TextEncoder();
    const entradas: EntradaZip[] = [{ caminho: "00-LEIA-PRIMEIRO-dossie.md", dados: enc.encode(dossie.markdown) }];
    const falhas: string[] = [];
    const total = arquivosZip.length;
    setZipando({ feitos: 0, total });
    try {
      const links = await linksEmLote(arquivosZip.map((a) => a.storage_path), 900);
      const fila = [...arquivosZip];
      let feitos = 0;
      const trabalhador = async () => {
        for (let item = fila.shift(); item; item = fila.shift()) {
          try {
            const url = links[item.storage_path];
            if (!url) throw new Error("sem link");
            const r = await fetch(url);
            if (!r.ok) throw new Error(String(r.status));
            entradas.push({ caminho: item.caminho, dados: new Uint8Array(await r.arrayBuffer()) });
          } catch { falhas.push(item.caminho); }
          feitos++;
          setZipando({ feitos, total });
        }
      };
      await Promise.all([trabalhador(), trabalhador(), trabalhador(), trabalhador()]); // 4 em paralelo
      if (falhas.length) entradas.push({ caminho: "00-arquivos-que-falharam.txt", dados: enc.encode("Estes arquivos não puderam ser baixados:\n" + falhas.join("\n")) });
      const zip = montarZip(entradas);
      baixarBlob(new Blob([zip as BlobPart], { type: "application/zip" }), `${dossie.nomeBase}.zip`);
      if (falhas.length) avisar(`${falhas.length} arquivo(s) não baixaram (lista dentro do ZIP)`, "erro");
      else avisar("ZIP baixado");
    } catch (e) { avisar(e instanceof Error ? e.message : "Falha ao montar o ZIP", "erro"); }
    finally { setZipando(null); }
  }

  return (
    <>
      {gatilho ? gatilho(() => void abrir()) : (
        <Botao onClick={() => void abrir()} title={passageiroId ? "Extrair os dados deste passageiro pra conferir na Claude" : "Extrair todos os dados pra conferir na Claude"}>
          ✨ Extrair p/ Claude
        </Botao>
      )}
      {aberto && (
        <Gaveta aberta largura={560} onFechar={() => setAberto(false)} titulo="Extrair dados para a Claude"
          subtitulo={`${passageiroId
            ? "Tudo deste passageiro: roteiro que ele vê, voos, passeios, hospedagem, quarto, vouchers e documentos."
            : "Tudo da viagem: roteiro dia a dia, voos, passeios, hospedagem/rooming, vouchers e os documentos de cada passageiro."} O texto já vem com as instruções do double check.`}
          rodape={<Botao onClick={() => setAberto(false)}>Fechar</Botao>}>
          {erro ? (
            <p className="text-[13px]" style={{ color: "var(--err-ink)" }}>{erro}</p>
          ) : !dossie ? (
            <p className="text-[13px]" style={{ color: "var(--ink3)" }}>Juntando os dados…</p>
          ) : (
            <div className="space-y-3 text-[13px]">
              <Passo n={1} titulo="Só o texto (rápido)">
                <p style={{ color: "var(--ink2)" }}>Copie e cole numa conversa nova da Claude. Ela confere o que está cadastrado e aponta o que falta.</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Botao variante="primario" onClick={() => void copiar()}>{copiado ? "✓ Copiado" : "Copiar texto"}</Botao>
                  <Botao onClick={() => baixarBlob(new Blob([dossie.markdown], { type: "text/markdown;charset=utf-8" }), `${dossie.nomeBase}.md`)}>Baixar texto (.md)</Botao>
                </div>
              </Passo>
              <Passo n={2} titulo="Texto + vouchers e documentos (conferência completa)">
                <p style={{ color: "var(--ink2)" }}>
                  Baixa um ZIP com o texto e os {dossie.arquivos.length} arquivo(s) organizados em pastas. Descompacte e arraste o
                  {" "}<b>00-LEIA-PRIMEIRO-dossie.md</b> + os PDFs que quiser conferir pra Claude — aí ela lê os vouchers e compara datas, nomes e hotéis com o roteiro.
                </p>
                <label className="mt-2 flex items-center gap-2 text-[12px]" style={{ color: "var(--ink)" }}>
                  <input type="checkbox" checked={comPessoais} onChange={(e) => setComPessoais(e.target.checked)} />
                  Incluir documentos pessoais (passaporte, vacina)
                </label>
                <div className="mt-2">
                  <Botao onClick={() => void baixarZip()} disabled={!!zipando || !arquivosZip.length}>
                    {zipando ? `Baixando ${zipando.feitos}/${zipando.total}…` : `Baixar ZIP (${arquivosZip.length} arquivos${tamanhoZip >= 100 * 1024 ? ` · ~${mb(tamanhoZip)}` : ""})`}
                  </Botao>
                </div>
              </Passo>
              <div className="rounded-lg p-2.5 text-[12px]" style={{ background: "var(--warn-bg)", color: "var(--warn-ink)" }}>
                Contém dados pessoais de clientes (LGPD). Use só na conta da Claude da agência e não compartilhe o arquivo fora do time.
              </div>
              <div>
                <div className="mb-1 text-[11px] uppercase tracking-wide" style={{ color: "var(--ink3)" }}>Prévia do texto</div>
                <pre className="max-h-[45vh] overflow-auto whitespace-pre-wrap rounded-lg p-3 font-mono text-[11px] leading-relaxed"
                  style={{ border: "1px solid var(--line)", background: "var(--card2)", color: "var(--ink)" }}>{dossie.markdown}</pre>
              </div>
            </div>
          )}
        </Gaveta>
      )}
    </>
  );
}

function Passo({ n, titulo, children }: { n: number; titulo: string; children: ReactNode }) {
  return (
    <div className="rounded-lg p-3" style={{ border: "1px solid var(--line)" }}>
      <div className="mb-1 flex items-center gap-2 font-semibold" style={{ color: "var(--ink)" }}>
        <span className="inline-flex h-5 w-5 items-center justify-center rounded-full text-[11px]" style={{ background: "var(--rel)", color: "#fff" }}>{n}</span>
        {titulo}
      </div>
      {children}
    </div>
  );
}
