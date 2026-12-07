// src/expedicoes/documentos/EnviarDocumentos.tsx
// -----------------------------------------------------------------------------
// Cadastro FÁCIL de documentos (07/12): arrasta 1 ou vários arquivos, cada um vira
// uma linha com "de quem" (passageiro ou a expedição) e "o que é" (passaporte,
// vacina, seguro, aéreo, voucher, cartão de embarque, contrato…). O nome do arquivo
// já sugere os dois (passaporte_maria_silva.pdf → Maria Silva + Passaporte).
// Ao enviar, cada documento sobe pro Drive (pasta certa) e atualiza a prontidão
// igual ao sistema antigo (documentos/anexar.ts).
// -----------------------------------------------------------------------------
import { useEffect, useMemo, useRef, useState } from "react";
import { Btn } from "@/components/ui";
import { useExp } from "../contexto";
import { formatarTamanho } from "../drive/arquivos";
import {
  adivinharPassageiro, adivinharTipo, arquivosDaCelula, passouDoTeto, tipoDoc, tiposDoEscopo, type TipoDoc,
} from "../lib/documentos/controle";
import type { ArquivoRow, ExpedicaoRow, PassageiroRequisitoRow, PassageiroRow } from "../lib/database";
import { anexarDocumento } from "./anexar";

const DA_EXPEDICAO = "__exp__";

type Item = {
  chave: string;
  arquivo: File;
  para: string; // "" = escolher · DA_EXPEDICAO · id do passageiro
  tipo: string; // "" = escolher · id do TipoDoc
  rotulo: string;
  validade: string;
  assinado: boolean;
  estado: "fila" | "enviando" | "ok" | "erro";
  msg?: string;
};

export interface PresetEnvio { paxId?: string | null; tipoId?: string | null }

let seq = 0;

export default function EnviarDocumentos({ exp, pax, requisitos, arquivos, onEnviou, preset, arquivosIniciais, compacto }: {
  exp: Pick<ExpedicaoRow, "id" | "destino">;
  pax: readonly PassageiroRow[];
  requisitos: readonly PassageiroRequisitoRow[];
  arquivos: readonly ArquivoRow[];
  onEnviou: () => void;
  preset?: PresetEnvio;
  /** Arquivos soltos na página (arrastar em qualquer aba do cockpit). */
  arquivosIniciais?: File[] | null;
  compacto?: boolean;
}) {
  const { avisar, somenteLeitura } = useExp();
  const [fila, setFila] = useState<Item[]>([]);
  const [arrastando, setArrastando] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const ativos = useMemo(() => [...pax].filter((p) => p.status_reserva !== "Cancelado")
    .sort((a, b) => a.nome_completo.localeCompare(b.nome_completo, "pt-BR")), [pax]);

  const novoItem = (f: File): Item => {
    const paraPreset = preset?.paxId ?? null;
    const tipoPreset = tipoDoc(preset?.tipoId);
    let para = paraPreset ?? (tipoPreset?.escopo === "exp" ? DA_EXPEDICAO : adivinharPassageiro(f.name, ativos) ?? (ativos.length === 1 ? ativos[0].id : ""));
    let tipo = tipoPreset?.id ?? "";
    if (!tipo) {
      const doPax = adivinharTipo(f.name, "pax");
      const daExp = adivinharTipo(f.name, "exp");
      if (para === DA_EXPEDICAO) tipo = daExp ?? "";
      else if (para) tipo = doPax ?? "";
      else if (doPax) tipo = doPax;
      else if (daExp) { tipo = daExp; para = DA_EXPEDICAO; }
    }
    return { chave: `d${++seq}`, arquivo: f, para, tipo, rotulo: "", validade: "", assinado: true, estado: "fila" };
  };
  const adicionar = (files: FileList | File[] | null | undefined) => {
    if (!files || !files.length) return;
    setFila((f) => [...f.filter((i) => i.estado !== "ok"), ...[...files].map(novoItem)]);
  };
  useEffect(() => { if (arquivosIniciais?.length) adicionar(arquivosIniciais); }, [arquivosIniciais]); // eslint-disable-line react-hooks/exhaustive-deps

  const mudar = (chave: string, patch: Partial<Item>) => setFila((f) => f.map((i) => {
    if (i.chave !== chave) return i;
    const n = { ...i, ...patch, estado: i.estado === "erro" ? "fila" as const : i.estado, msg: undefined };
    // Trocou "de quem" entre passageiro e expedição: o tipo precisa ser do mesmo lado.
    if ("para" in patch) {
      const escopo = n.para === DA_EXPEDICAO ? "exp" : "pax";
      if (tipoDoc(n.tipo)?.escopo !== escopo) n.tipo = adivinharTipo(n.arquivo.name, escopo) ?? "";
    }
    return n;
  }));

  const pendentes = fila.filter((i) => i.estado === "fila" || i.estado === "erro");
  const incompletos = pendentes.filter((i) => !i.para || !i.tipo);

  const enviar = async () => {
    if (!pendentes.length) return;
    if (incompletos.length) { avisar(`Escolha de quem é e o que é em ${incompletos.length === 1 ? "1 arquivo" : `${incompletos.length} arquivos`}.`, "erro"); return; }
    setEnviando(true);
    let ok = 0; let falhas = 0;
    const avisos: string[] = [];
    const contagem = new Map<string, number>(); // teto por pessoa+tipo dentro do lote
    for (const it of pendentes) {
      const t = tipoDoc(it.tipo) as TipoDoc;
      const p = it.para === DA_EXPEDICAO ? null : ativos.find((x) => x.id === it.para) ?? null;
      if (t.max != null && p && t.requisito) {
        const k = `${p.id}|${t.id}`;
        const ja = contagem.get(k) ?? arquivosDaCelula(t.requisito, p, arquivos).length;
        const teto = passouDoTeto(t, ja, 1);
        if (teto) { setFila((f) => f.map((i) => (i.chave === it.chave ? { ...i, estado: "erro", msg: teto } : i))); falhas++; continue; }
        contagem.set(k, ja + 1);
      }
      setFila((f) => f.map((i) => (i.chave === it.chave ? { ...i, estado: "enviando", msg: undefined } : i)));
      try {
        const r = await anexarDocumento({
          exp, pax: p, tipo: t, arquivo: it.arquivo, requisitos, rotulo: it.rotulo || null,
          validade: it.validade || null, contratoAssinado: t.id === "contrato" ? it.assinado : undefined,
        });
        if (r.aviso) avisos.push(r.aviso);
        ok++;
        setFila((f) => f.map((i) => (i.chave === it.chave ? { ...i, estado: "ok", msg: r.aviso ?? undefined } : i)));
      } catch (e) {
        falhas++;
        const msg = e instanceof Error ? e.message : "Não foi possível enviar.";
        setFila((f) => f.map((i) => (i.chave === it.chave ? { ...i, estado: "erro", msg } : i)));
      }
    }
    setEnviando(false);
    if (ok) onEnviou();
    if (ok && !falhas) avisar(ok === 1 ? "Documento cadastrado" : `${ok} documentos cadastrados`);
    else if (falhas) avisar(`${ok} enviado(s), ${falhas} com erro — veja na lista.`, "erro");
    if (avisos.length && !falhas) avisar(avisos[0]);
  };

  if (somenteLeitura) {
    return <p className="dc-nota">Seu perfil é só leitura nas Expedições — dá pra ver o controle, mas não cadastrar documentos.</p>;
  }

  return (
    <div className="dc-envio">
      <button type="button" className={`dc-solta${arrastando ? " dc-solta--on" : ""}${compacto ? " dc-solta--compacto" : ""}`}
        onClick={() => input.current?.click()}
        onDragOver={(e) => { e.preventDefault(); setArrastando(true); }}
        onDragLeave={() => setArrastando(false)}
        onDrop={(e) => { e.preventDefault(); setArrastando(false); adicionar(e.dataTransfer.files); }}>
        <span className="dc-solta__ic" aria-hidden>⇪</span>
        <b>Arraste os documentos aqui</b>
        <span>ou clique pra escolher · PDF, imagem ou Office · até 15 MB cada</span>
        {!compacto && <span className="dc-solta__dica">Dica: com o nome da pessoa e do documento no arquivo (ex.: <i>passaporte_maria_silva.pdf</i>) já vem tudo preenchido.</span>}
      </button>
      <input ref={input} type="file" multiple hidden accept="image/*,application/pdf,.doc,.docx,.xls,.xlsx,.csv"
        onChange={(e) => { adicionar(e.target.files); e.target.value = ""; }} />

      {fila.length > 0 && (
        <>
          <ul className="dc-fila" aria-label="Documentos pra enviar">
            {fila.map((it) => {
              const t = tipoDoc(it.tipo);
              const escopo = it.para === DA_EXPEDICAO ? "exp" : "pax";
              const travado = it.estado === "enviando" || it.estado === "ok";
              return (
                <li key={it.chave} className={`dc-item dc-item--${it.estado}`}>
                  <div className="dc-item__arq">
                    <span className="dc-item__nome" title={it.arquivo.name}>{it.arquivo.name}</span>
                    <span className="dc-nota">{formatarTamanho(it.arquivo.size)}</span>
                  </div>
                  <label className="dc-campo">
                    <span>De quem</span>
                    <select className="rel-input" value={it.para} disabled={travado} onChange={(e) => mudar(it.chave, { para: e.target.value })}>
                      <option value="">Escolha…</option>
                      <option value={DA_EXPEDICAO}>Da expedição (todo o grupo)</option>
                      <optgroup label="Passageiros">
                        {ativos.map((p) => <option key={p.id} value={p.id}>{p.nome_completo}{p.tipo === "Líder" ? " · líder" : ""}</option>)}
                      </optgroup>
                    </select>
                  </label>
                  <label className="dc-campo">
                    <span>O que é</span>
                    <select className="rel-input" value={it.tipo} disabled={travado || !it.para} onChange={(e) => mudar(it.chave, { tipo: e.target.value })}>
                      <option value="">{it.para ? "Escolha…" : "Escolha de quem antes"}</option>
                      {tiposDoEscopo(escopo).map((x) => <option key={x.id} value={x.id}>{x.rotulo}</option>)}
                    </select>
                  </label>
                  {t?.nomeNoPortal && (
                    <label className="dc-campo">
                      <span>Nome no ExpedAmigo</span>
                      <input className="rel-input" value={it.rotulo} disabled={travado} placeholder={it.arquivo.name.replace(/\.[^.]+$/, "")}
                        onChange={(e) => mudar(it.chave, { rotulo: e.target.value })} />
                    </label>
                  )}
                  {t?.validade && escopo === "pax" && (
                    <label className="dc-campo dc-campo--data">
                      <span>Validade (opcional)</span>
                      <input type="date" className="rel-input" value={it.validade} disabled={travado} onChange={(e) => mudar(it.chave, { validade: e.target.value })} />
                    </label>
                  )}
                  {t?.id === "contrato" && (
                    <label className="dc-check">
                      <input type="checkbox" checked={it.assinado} disabled={travado} onChange={(e) => mudar(it.chave, { assinado: e.target.checked })} />
                      É o contrato assinado
                    </label>
                  )}
                  <div className="dc-item__fim">
                    {it.estado === "enviando" && <span className="dc-nota">Enviando…</span>}
                    {it.estado === "ok" && <span className="dc-ok">✓ Cadastrado</span>}
                    {it.estado !== "enviando" && it.estado !== "ok" && (
                      <button type="button" className="dc-x" aria-label={`Tirar ${it.arquivo.name} da lista`} onClick={() => setFila((f) => f.filter((i) => i.chave !== it.chave))}>×</button>
                    )}
                  </div>
                  {(t?.dica || it.msg) && <p className={`dc-item__msg${it.estado === "erro" ? " dc-item__msg--erro" : ""}`}>{it.msg ?? t?.dica}</p>}
                </li>
              );
            })}
          </ul>
          <div className="dc-envio__acoes">
            {incompletos.length > 0 && <span className="dc-nota">{incompletos.length === 1 ? "1 arquivo" : `${incompletos.length} arquivos`} sem “de quem” ou “o que é”.</span>}
            {fila.some((i) => i.estado === "ok") && <Btn size="sm" variant="ghost" onClick={() => setFila((f) => f.filter((i) => i.estado !== "ok"))}>Limpar enviados</Btn>}
            <Btn variant="primary" disabled={enviando || !pendentes.length} onClick={() => void enviar()}>
              {enviando ? "Enviando…" : pendentes.length ? `Cadastrar ${pendentes.length === 1 ? "1 documento" : `${pendentes.length} documentos`}` : "Tudo enviado"}
            </Btn>
          </div>
        </>
      )}
    </div>
  );
}
