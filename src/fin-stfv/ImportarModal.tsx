// src/fin-stfv/ImportarModal.tsx — "Importar › Por planilha" (lançamentos ou cadastros).
import { useMemo, useState } from "react";
import type { TipoLanc } from "./db";
import { CAMPOS_LANC, CAMPOS_PESSOA, gravarLancamentos, gravarPessoas, lerPlanilha, prepararLancamentos, reconhecer, type Linha } from "./importar";
import { Botao, Modal, Sel, msgErro, useCad } from "./comp";

type Alvo = { tipo: "lanc"; lanc: TipoLanc } | { tipo: "pessoa"; papel: "cliente" | "fornecedor" };

export default function ImportarModal({ alvo, onFechar, onFeito }: { alvo: Alvo; onFechar: () => void; onFeito: (m: string) => void }) {
  const cad = useCad();
  const campos = alvo.tipo === "lanc" ? CAMPOS_LANC : CAMPOS_PESSOA;
  const [arq, setArq] = useState<string>("");
  const [colunas, setColunas] = useState<string[]>([]);
  const [linhas, setLinhas] = useState<Linha[]>([]);
  const [mapa, setMapa] = useState<Record<string, string>>({});
  const [erro, setErro] = useState<string | null>(null);
  const [progresso, setProgresso] = useState<string | null>(null);

  async function abrir(f: File | undefined) {
    if (!f) return;
    setErro(null);
    try {
      const r = await lerPlanilha(f);
      if (!r.linhas.length) throw new Error("Não achei linhas nessa planilha.");
      setArq(f.name); setColunas(r.colunas); setLinhas(r.linhas); setMapa(reconhecer(r.colunas, campos));
    } catch (e) { setErro(msgErro(e)); }
  }
  const prep = useMemo(() => (alvo.tipo === "lanc" && linhas.length ? prepararLancamentos(alvo.lanc, linhas, mapa, cad) : null), [alvo, linhas, mapa, cad]);
  const faltam = campos.filter((c) => c.obrig && !mapa[c.id]);

  async function importar() {
    setErro(null);
    try {
      if (alvo.tipo === "lanc") {
        if (!prep?.prontas.length) throw new Error("Nenhuma linha válida para importar.");
        setProgresso("Importando…");
        const r = await gravarLancamentos(alvo.lanc, prep.prontas, cad, (a, b) => setProgresso(`Importando ${a} de ${b}…`));
        await cad.recarregar();
        onFeito(`${r.criados} lançamento(s) importado(s)${r.repetidos ? `; ${r.repetidos} já existiam` : ""}${r.semConta ? `; ${r.semConta} baixa(s) sem conta ficaram em aberto` : ""}.`);
      } else {
        setProgresso("Importando…");
        const r = await gravarPessoas(alvo.papel, linhas, mapa, cad);
        await cad.recarregar();
        onFeito(`${r.criados} cadastro(s) novo(s), ${r.atualizados} atualizado(s)${r.erros ? `, ${r.erros} linha(s) sem nome` : ""}.`);
      }
      onFechar();
    } catch (e) { setErro(msgErro(e)); setProgresso(null); }
  }

  const titulo = alvo.tipo === "lanc" ? `Importar ${alvo.lanc === "pagar" ? "contas a pagar" : "contas a receber"} por planilha` : `Importar ${alvo.papel === "cliente" ? "clientes" : "fornecedores"} por planilha`;
  return (
    <Modal aberto titulo={titulo} onFechar={onFechar} largura={860}
      rodape={<>
        <Botao variante="fantasma" onClick={onFechar} disabled={!!progresso}>Cancelar</Botao>
        <Botao variante="primario" onClick={importar} disabled={!linhas.length || faltam.length > 0 || !!progresso}>{progresso ?? "Importar"}</Botao>
      </>}>
      {erro && <p role="alert" style={{ color: "var(--err-ink)", fontSize: 13, marginBottom: 8 }}>{erro}</p>}
      <p style={{ fontSize: 13, color: "var(--ink2)", marginBottom: 10 }}>
        Use a planilha exportada do Conta Azul (.xlsx ou .csv). {alvo.tipo === "lanc" ? "Cada linha vira um lançamento (uma parcela). Linhas com data de pagamento entram já baixadas. Importar de novo a mesma planilha não duplica." : "Cadastros com o mesmo CPF/CNPJ ou nome são atualizados, não duplicados."}
      </p>
      <label className="qs-btn" style={{ cursor: "pointer" }}>
        {arq ? `Trocar arquivo (${arq})` : "Escolher planilha"}
        <input type="file" accept=".xlsx,.csv,.txt" style={{ display: "none" }} onChange={(e) => { void abrir(e.target.files?.[0]); e.target.value = ""; }} />
      </label>
      {linhas.length > 0 && (
        <>
          <div className="stfv-sec">Colunas da planilha ({linhas.length} linhas)</div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 8 }}>
            {campos.map((c) => (
              <label key={c.id} style={{ display: "grid", gap: 3, fontSize: 12.5 }}>
                <span style={{ color: c.obrig && !mapa[c.id] ? "var(--err-ink)" : "var(--ink2)", fontWeight: 600 }}>{c.rotulo}{c.obrig ? " *" : ""}</span>
                <Sel value={mapa[c.id] ?? ""} onChange={(e) => setMapa((m) => ({ ...m, [c.id]: e.target.value }))}>
                  <option value="">(não importar)</option>
                  {colunas.map((col) => <option key={col} value={col}>{col}</option>)}
                </Sel>
              </label>
            ))}
          </div>
          {prep && (
            <div className="rel-card" style={{ padding: 12, marginTop: 12, fontSize: 13, display: "grid", gap: 4 }}>
              <span><b>{prep.previa.ok}</b> linha(s) prontas para importar · <b>{prep.previa.baixadas}</b> já {alvo.tipo === "lanc" && alvo.lanc === "pagar" ? "pagas" : "recebidas"}</span>
              {prep.previa.pessoasNovas.length > 0 && <span>{prep.previa.pessoasNovas.length} {alvo.tipo === "lanc" && alvo.lanc === "pagar" ? "fornecedor(es)" : "cliente(s)"} novo(s) serão cadastrados.</span>}
              {prep.previa.semCategoria > 0 && <span style={{ color: "var(--warn-ink)" }}>{prep.previa.semCategoria} linha(s) sem categoria reconhecida (entram sem categoria; dá para corrigir depois).</span>}
              {prep.previa.erros.length > 0 && <span style={{ color: "var(--err-ink)" }}>{prep.previa.erros.length} linha(s) ignoradas: {prep.previa.erros.slice(0, 5).map((e) => `linha ${e.linha} (${e.motivo})`).join(", ")}{prep.previa.erros.length > 5 ? "…" : ""}</span>}
            </div>
          )}
          <div className="stfv-sec">Primeiras linhas</div>
          <div style={{ overflowX: "auto", border: "1px solid var(--line)", borderRadius: 10 }}>
            <table className="stfv-tab"><thead><tr>{colunas.slice(0, 10).map((c) => <th key={c}>{c}</th>)}</tr></thead>
              <tbody>{linhas.slice(0, 5).map((l, i) => <tr key={i}>{colunas.slice(0, 10).map((c) => <td key={c} style={{ whiteSpace: "nowrap" }}>{l[c]}</td>)}</tr>)}</tbody>
            </table>
          </div>
        </>
      )}
    </Modal>
  );
}
