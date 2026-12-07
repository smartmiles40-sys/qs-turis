// src/expedicoes/documentos/PainelDocumentos.tsx
// -----------------------------------------------------------------------------
// Aba "DOCUMENTOS" do cockpit (07/12, pedido do Bruno: "um lugar fácil pra
// cadastrar as documentações e fazer o controle").
//   1. Cadastrar: arrasta os arquivos, escolhe de quem e o que é (já vem sugerido).
//   2. Controle: passageiros × documentos exigidos pelo destino (as mesmas checagens
//      da prontidão): ✓ ok · ✕ falta · ! venceu/vence/reprovado · D dispensado.
//      Clicar numa célula mostra os arquivos e já deixa anexar aquele documento.
//   3. Documentos da expedição (do grupo), por pasta.
// A gaveta "Cadastrar documento" (botão no topo do cockpit, ou arrastar um arquivo
// em qualquer aba) usa o mesmo formulário.
// -----------------------------------------------------------------------------
import { useMemo, useState } from "react";
import { Btn } from "@/components/ui";
import { useExp } from "../contexto";
import { Carregando, Gaveta } from "../ui";
import { abrirArquivo } from "../drive/arquivos";
import {
  arquivosDaCelula, filtrarControle, rotuloColuna, tipoDocDaColuna, type CelulaDoc, type FiltroDocs, type LinhaDoc,
} from "../lib/documentos/controle";
import { CATEGORIA_ARQUIVO } from "../lib/constants";
import type { ArquivoRow, ExpedicaoRow, PassageiroRow } from "../lib/database";
import EnviarDocumentos, { type PresetEnvio } from "./EnviarDocumentos";
import { useDocumentos } from "./useDocumentos";
import "./documentos.css";

const SIMBOLO: Record<CelulaDoc["estado"], string> = { ok: "✓", dispensado: "D", falta: "✕", validade: "!", na: "—" };
const ROTULO_ESTADO: Record<CelulaDoc["estado"], string> = { ok: "ok", dispensado: "dispensado", falta: "falta", validade: "venceu, vence ou reprovado", na: "não se aplica" };
/** Fotos do roteiro, vouchers dos itens do ExpedAmigo etc. — não são "documento" do grupo (ficam no Drive). */
const MARCADORES_APP = new Set(["Foto roteiro", "Foto passeio opcional", "Voucher hospedagem", "Voucher", "Voucher da hospedagem", "PDF 1", "PDF 2"]);

function useAbrir() {
  const { avisar } = useExp();
  return (a: ArquivoRow) => void abrirArquivo(a.storage_path).catch((e) => avisar(e instanceof Error ? e.message : "Não foi possível abrir", "erro"));
}

export default function PainelDocumentos({ exp, onIrPassageiro }: { exp: ExpedicaoRow; onIrPassageiro: (paxId: string) => void }) {
  const { dados, ativos, controle, erro, recarregar } = useDocumentos(exp);
  const [filtro, setFiltro] = useState<FiltroDocs>("todos");
  const [busca, setBusca] = useState("");
  const [coluna, setColuna] = useState<string | null>(null);
  const [celula, setCelula] = useState<{ pax: PassageiroRow; coluna: string } | null>(null);
  const abrir = useAbrir();

  const linhas = useMemo(() => (controle ? filtrarControle(controle.linhas, filtro, busca, coluna) : []), [controle, filtro, busca, coluna]);
  const docsExp = useMemo(() => (dados?.arquivos ?? []).filter((a) => a.expedicao_id === exp.id && !a.passageiro_id && !MARCADORES_APP.has((a.descricao ?? "").trim())), [dados, exp.id]);

  if (erro && !dados) return <p className="dc-nota">Não deu pra carregar os documentos: {erro}</p>;
  if (!dados || !controle) return <Carregando />;
  const r = controle.resumo;
  const paxPorId = new Map(ativos.map((p) => [p.id, p]));

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <section className="ck-card" aria-label="Cadastrar documentos">
        <div className="ck-card__h">
          <h3 className="ck-h3">Cadastrar documentos</h3>
          <span className="ck-nota">Cai na pasta certa do Drive e já atualiza a prontidão do passageiro.</span>
        </div>
        <EnviarDocumentos exp={exp} pax={ativos} requisitos={dados.requisitos} arquivos={dados.arquivos} onEnviou={() => void recarregar()} />
      </section>

      <section className="ck-card dc-mx" aria-label="Controle de documentação">
        <div className="ck-card__h">
          <h3 className="ck-h3">Controle de documentação</h3>
          <span className="ck-nota">{exp.destino}: o que o destino exige de cada passageiro confirmado ou pré-reservado.</span>
        </div>
        <div className="dc-resumo" role="group" aria-label="Resumo">
          <button type="button" className="dc-kpi dc-kpi--ok" aria-pressed={filtro === "completos"} onClick={() => { setFiltro(filtro === "completos" ? "todos" : "completos"); setColuna(null); }}>
            <b>{r.completos}<small style={{ fontSize: 13, color: "var(--muted)" }}> / {r.pax}</small></b><span>passageiros com tudo em dia</span>
          </button>
          <button type="button" className={`dc-kpi${r.faltas ? " dc-kpi--danger" : ""}`} aria-pressed={filtro === "pendentes"} onClick={() => { setFiltro(filtro === "pendentes" ? "todos" : "pendentes"); setColuna(null); }}>
            <b>{r.faltas}</b><span>documentos faltando</span>
          </button>
          <button type="button" className={`dc-kpi${r.validades ? " dc-kpi--warn" : ""}`} aria-pressed={false} onClick={() => { setFiltro("pendentes"); setColuna(null); }}>
            <b>{r.validades}</b><span>vencidos, vencendo ou reprovados</span>
          </button>
        </div>

        <div className="dc-mx__bar">
          <input className="rel-input" style={{ maxWidth: 260 }} placeholder="Buscar passageiro…" value={busca} onChange={(e) => setBusca(e.target.value)} aria-label="Buscar passageiro" />
          <div className="dc-legenda" aria-label="Legenda">
            <span><span className="dc-cel dc-cel--ok">✓</span> ok</span>
            <span><span className="dc-cel dc-cel--falta dc-cel--grave">✕</span> falta (bloqueia)</span>
            <span><span className="dc-cel dc-cel--falta">✕</span> falta</span>
            <span><span className="dc-cel dc-cel--validade">!</span> venceu / vence / reprovado</span>
            <span><span className="dc-cel dc-cel--dispensado">D</span> dispensado</span>
          </div>
        </div>
        {coluna && (
          <p className="dc-nota" style={{ margin: 0 }}>Só quem tem pendência em <b>{coluna}</b>. <button type="button" className="dc-x" style={{ fontSize: 12.5, padding: "2px 6px" }} onClick={() => setColuna(null)}>mostrar todos</button></p>
        )}

        {controle.linhas.length === 0 ? (
          <p className="dc-nota">Nenhum passageiro confirmado ou pré-reservado nesta {exp.tipo === "pacote" ? "viagem" : "expedição"}.</p>
        ) : (
          <div className="dc-mx__scroll">
            <table>
              <thead>
                <tr>
                  <th scope="col">Passageiro</th>
                  {controle.colunas.map((c) => (
                    <th key={c} scope="col">
                      <button type="button" aria-pressed={coluna === c} title={`Filtrar quem tem pendência em ${c}`} onClick={() => setColuna(coluna === c ? null : c)}>
                        {rotuloColuna(c)}
                        {r.porColuna[c] ? <em>{r.porColuna[c]} pend.</em> : <em style={{ color: "transparent" }}>·</em>}
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {linhas.map((l: LinhaDoc) => {
                  const p = paxPorId.get(l.paxId);
                  return (
                    <tr key={l.paxId}>
                      <td>
                        <button type="button" onClick={() => onIrPassageiro(l.paxId)} title="Abrir a ficha do passageiro">{l.nome}</button>
                        <small>{l.faltas + l.validades ? `${l.faltas + l.validades} pendência${l.faltas + l.validades > 1 ? "s" : ""}` : "tudo em dia"}{p?.tipo === "Líder" ? " · líder" : ""}</small>
                      </td>
                      {controle.colunas.map((c) => {
                        const cel = l.celulas[c];
                        return (
                          <td key={c}>
                            <button type="button" className={`dc-cel dc-cel--${cel.estado}${cel.grave ? " dc-cel--grave" : ""}`}
                              title={`${c}: ${cel.texto}${cel.arquivos ? ` · ${cel.arquivos} arquivo${cel.arquivos > 1 ? "s" : ""}` : ""}`}
                              aria-label={`${l.nome}, ${c}: ${ROTULO_ESTADO[cel.estado]}`}
                              onClick={() => p && setCelula({ pax: p, coluna: c })}>
                              {SIMBOLO[cel.estado]}{cel.arquivos > 1 ? <small>{cel.arquivos}</small> : null}
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
                {!linhas.length && (
                  <tr><td colSpan={controle.colunas.length + 1} className="dc-nota" style={{ textAlign: "left" }}>Ninguém neste filtro.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        )}
        <p className="dc-nota" style={{ margin: 0 }}>Cartão de embarque e Vouchers não entram na prontidão: mostram o que o viajante já recebe no ExpedAmigo.</p>
      </section>

      <section className="ck-card" aria-label="Documentos da expedição">
        <div className="ck-card__h">
          <h3 className="ck-h3">Documentos da {exp.tipo === "pacote" ? "viagem" : "expedição"} (do grupo)</h3>
          <span className="ck-nota">{docsExp.length ? `${docsExp.length} arquivo${docsExp.length > 1 ? "s" : ""}` : "nenhum ainda"} · o Drive completo fica na aba Arquivos</span>
        </div>
        {docsExp.length === 0 ? <p className="dc-nota" style={{ margin: 0 }}>Aéreo do grupo, reservas de hotel, apólice, contrato com fornecedor, documento do líder… arraste acima e escolha “Da expedição”.</p> : (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))", gap: 14 }}>
            {CATEGORIA_ARQUIVO.filter((cat) => docsExp.some((a) => a.categoria === cat)).map((cat) => (
              <div key={cat} className="dc-grupo">
                <h4>{cat}</h4>
                <ul className="dc-arqs">
                  {docsExp.filter((a) => a.categoria === cat).map((a) => (
                    <li key={a.id}>
                      <span title={a.nome}>{a.descricao && a.descricao !== a.nome ? `${a.nome} · ${a.descricao}` : a.nome}</span>
                      <button type="button" onClick={() => abrir(a)}>Ver</button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </section>

      {celula && (
        <GavetaCelula exp={exp} pax={celula.pax} coluna={celula.coluna} dados={dados} linha={controle.linhas.find((l) => l.paxId === celula.pax.id) ?? null}
          onFechar={() => setCelula(null)} onEnviou={() => void recarregar()} onIrPassageiro={onIrPassageiro} />
      )}
    </div>
  );
}

function GavetaCelula({ exp, pax, coluna, dados, linha, onFechar, onEnviou, onIrPassageiro }: {
  exp: ExpedicaoRow; pax: PassageiroRow; coluna: string; dados: NonNullable<ReturnType<typeof useDocumentos>["dados"]>; linha: LinhaDoc | null;
  onFechar: () => void; onEnviou: () => void; onIrPassageiro: (paxId: string) => void;
}) {
  const abrir = useAbrir();
  const cel = linha?.celulas[coluna];
  const arqs = arquivosDaCelula(coluna, pax, dados.arquivos);
  const t = tipoDocDaColuna(coluna);
  const preset: PresetEnvio = { paxId: pax.id, tipoId: t?.id ?? null };
  const tom = !cel ? "" : cel.estado === "ok" ? "var(--ok-bg)" : cel.estado === "falta" || cel.estado === "validade" ? (cel.grave ? "var(--danger-bg)" : "var(--warn-bg)") : "var(--surface-2)";
  return (
    <Gaveta aberta titulo={`${coluna} · ${pax.nome_completo}`} subtitulo={exp.nome} onFechar={onFechar} largura={620}
      rodape={<><Btn onClick={() => onIrPassageiro(pax.id)}>Abrir prontidão completa</Btn><Btn variant="primary" onClick={onFechar}>Fechar</Btn></>}>
      <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        {cel && <div className="dc-estado" style={{ background: tom }}><b>{SIMBOLO[cel.estado]} {ROTULO_ESTADO[cel.estado]}</b> — {cel.texto}</div>}
        <div className="dc-grupo">
          <h4>Arquivos</h4>
          {arqs.length ? (
            <ul className="dc-arqs">
              {arqs.map((a) => (
                <li key={a.id}><span title={a.nome}>{a.nome}</span><button type="button" onClick={() => abrir(a)}>Ver</button></li>
              ))}
            </ul>
          ) : coluna === "Passaporte" && pax.passaporte_arquivo_id ? (
            <p className="dc-nota" style={{ margin: 0 }}>Anexado (guardado em outra expedição da pessoa).</p>
          ) : <p className="dc-nota" style={{ margin: 0 }}>Nenhum arquivo ainda.</p>}
          <p className="dc-nota" style={{ margin: 0 }}>Pra trocar status, validade, dispensar ou apagar um arquivo, use “Abrir prontidão completa”.</p>
        </div>
        {t ? (
          <div className="dc-grupo">
            <h4>Anexar {t.rotulo.toLowerCase()}</h4>
            <EnviarDocumentos exp={exp} pax={[pax]} requisitos={dados.requisitos} arquivos={dados.arquivos} onEnviou={onEnviou} preset={preset} compacto />
          </div>
        ) : null}
      </div>
    </Gaveta>
  );
}

/** Gaveta "Cadastrar documento" do topo do cockpit (abre de qualquer aba; aceita arquivos soltos na página). */
export function GavetaCadastrarDocumento({ exp, arquivos, onFechar, onVerControle }: {
  exp: ExpedicaoRow; arquivos: File[] | null; onFechar: () => void; onVerControle: () => void;
}) {
  const { dados, ativos, controle, recarregar } = useDocumentos(exp);
  return (
    <Gaveta aberta titulo="Cadastrar documentos" subtitulo={`${exp.nome} · cai na pasta certa e atualiza a prontidão`} onFechar={onFechar} largura={860}
      rodape={<><Btn onClick={onVerControle}>Ver controle de documentação</Btn><Btn variant="primary" onClick={onFechar}>Fechar</Btn></>}>
      {!dados ? <Carregando /> : (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {controle && controle.resumo.pax > 0 && (
            <p className="dc-nota" style={{ margin: 0 }}>
              {controle.resumo.completos} de {controle.resumo.pax} passageiros com tudo em dia · {controle.resumo.faltas} documento{controle.resumo.faltas === 1 ? "" : "s"} faltando
              {controle.resumo.validades ? ` · ${controle.resumo.validades} vencido(s)/vencendo` : ""}.
            </p>
          )}
          <EnviarDocumentos exp={exp} pax={ativos} requisitos={dados.requisitos} arquivos={dados.arquivos} onEnviou={() => void recarregar()} arquivosIniciais={arquivos} />
        </div>
      )}
    </Gaveta>
  );
}
