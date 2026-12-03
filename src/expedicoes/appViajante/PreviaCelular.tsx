// src/expedicoes/appViajante/PreviaCelular.tsx
// -----------------------------------------------------------------------------
// Prévia do app do viajante numa moldura de celular (03/12). Desenha o MESMO jsonb
// que o app recebe (app_viagem, via ops_app_viagem_previa da 0484) — sem valores.
// O app de verdade ainda não tem front no repo: o visual aqui é uma aproximação;
// o que importa é o CONTEÚDO (o que o viajante vai ver e o que está vazio).
// Parte vazia aparece tracejada: "o app abre esta parte vazia".
// -----------------------------------------------------------------------------
import { useEffect, useRef, type ReactNode } from "react";
import { formatDate } from "../lib/utils";
import type { PreviaApp } from "../lib/appViajante/dados";
import type { IdSecaoApp } from "../lib/appViajante/secoes";

export type EstadoPrevia =
  | { tipo: "carregando" }
  | { tipo: "sem-pax" }
  | { tipo: "sem-funcao" }
  | { tipo: "erro"; msg: string }
  | { tipo: "ok"; previa: PreviaApp };

const NAV: { id: IdSecaoApp | "inicio"; rotulo: string; ic: string }[] = [
  { id: "inicio", rotulo: "Início", ic: "⌂" },
  { id: "roteiro", rotulo: "Roteiro", ic: "☰" },
  { id: "voos", rotulo: "Voos", ic: "✈" },
  { id: "documentos", rotulo: "Docs", ic: "▤" },
  { id: "checklist", rotulo: "Checklist", ic: "✓" },
];

export default function PreviaCelular({ estado, foco }: { estado: EstadoPrevia; foco: { secao: IdSecaoApp; n: number } | null }) {
  const tela = useRef<HTMLDivElement>(null);
  const rolar = (id: string) => {
    const alvo = tela.current?.querySelector<HTMLElement>(`[data-sec="${id}"]`);
    if (alvo && tela.current) tela.current.scrollTo({ top: alvo.offsetTop - 8, behavior: "smooth" });
  };
  useEffect(() => { if (foco) rolar(foco.secao); }, [foco]);

  return (
    <div className="av-cel" aria-label="Prévia do app do viajante">
      <div className="av-cel__moldura">
        <div className="av-cel__ilha" aria-hidden />
        <div className="av-cel__status" aria-hidden><span>9:41</span><span>●●● ▮</span></div>
        <div className="av-cel__tela" ref={tela}>
          {estado.tipo === "carregando" && <p className="av-cel__msg">Carregando a prévia…</p>}
          {estado.tipo === "sem-pax" && <p className="av-cel__msg">Nenhum passageiro confirmado ou pré-reservado — sem ninguém pra “ver como”.</p>}
          {estado.tipo === "sem-funcao" && <p className="av-cel__msg">A prévia precisa da migration <b>0484</b> no banco (leitura do app pelo Operacional). As seções ao lado funcionam mesmo assim.</p>}
          {estado.tipo === "erro" && <p className="av-cel__msg">Não deu pra montar a prévia: {estado.msg}</p>}
          {estado.tipo === "ok" && <Conteudo v={estado.previa} />}
        </div>
        <nav className="av-cel__nav" aria-label="Navegação da prévia">
          {NAV.map((n) => (
            <button key={n.id} type="button" onClick={() => rolar(n.id)} disabled={estado.tipo !== "ok"}>
              <span aria-hidden>{n.ic}</span>{n.rotulo}
            </button>
          ))}
        </nav>
      </div>
    </div>
  );
}

function Bloco({ id, titulo, vazio, children }: { id: string; titulo: string; vazio: boolean; children?: ReactNode }) {
  return (
    <section className="av-app__bloco" data-sec={id}>
      <h4>{titulo}</h4>
      {vazio ? <p className="av-app__vazio">O app abre esta parte vazia</p> : children}
    </section>
  );
}

const dt = (d: string | null | undefined) => (d ? formatDate(d, "dd/MM") : "");
const corte = (t: string | null | undefined, n: number) => (!t ? "" : t.length > n ? `${t.slice(0, n).trimEnd()}…` : t);

function Conteudo({ v }: { v: PreviaApp }) {
  const c = v.cabecalho;
  const meus = v.voos.filter((x) => x.escopo === "meu");
  const pendAbertas = v.pendencias.filter((p) => p.situacao !== "ok");
  const contatos = [v.contatos?.operacional, v.contatos?.relacionamento].filter((x): x is { nome: string | null; whatsapp: string | null } => Boolean(x?.nome));
  return (
    <div className="av-app">
      <section className="av-app__capa" data-sec="inicio">
        <span className="av-app__ola">Olá, {v.viajante.nome.split(/\s+/)[0]}!</span>
        <strong className="av-app__titulo">{c.destino ?? c.titulo}</strong>
        <span className="av-app__sub">{c.data_embarque ? `${formatDate(c.data_embarque)} → ${formatDate(c.data_retorno)}` : "sem datas"}{c.turma ? ` · ${c.turma.nome}` : ""}</span>
        {c.fase === "proxima" && c.dias_para_embarque != null && c.dias_para_embarque >= 0 && (
          <span className="av-app__contagem"><b>{c.dias_para_embarque}</b> {c.dias_para_embarque === 1 ? "dia" : "dias"} pro embarque</span>
        )}
        {c.fase === "em_andamento" && <span className="av-app__contagem">Em viagem</span>}
        {c.status_reserva === "Pré-reserva" && <span className="av-app__chip av-app__chip--warn">Pré-reserva</span>}
      </section>

      {pendAbertas.length > 0 && (
        <div className="av-app__alerta">
          {pendAbertas.length} pendência{pendAbertas.length > 1 ? "s" : ""} pra embarcar{v.pendencias_resumo.bloqueiam_embarque ? ` (${v.pendencias_resumo.bloqueiam_embarque} bloqueiam o embarque)` : ""}
        </div>
      )}

      <Bloco id="atualizacoes" titulo="Atualizações" vazio={v.eventos.length === 0}>
        <ul className="av-app__lista">
          {v.eventos.slice(0, 4).map((e) => (
            <li key={e.id}><b>{e.titulo}</b>{e.detalhe && <span>{corte(e.detalhe, 90)}</span>}<em>{formatDate(e.criado_em, "dd/MM HH:mm")}</em></li>
          ))}
        </ul>
      </Bloco>

      <Bloco id="roteiro" titulo={`Roteiro${v.roteiro.length ? ` · ${v.roteiro.length} dias` : ""}`} vazio={v.roteiro.length === 0}>
        <ol className="av-app__dias">
          {v.roteiro.map((d, i) => (
            <li key={`${d.dia}-${i}`}>
              <span className="av-app__dia">Dia {d.dia}<em>{dt(d.data)}</em></span>
              <span className="av-app__diatx">
                <b>{d.titulo || <i className="av-app__falta">sem título</i>}</b>
                {d.extensao && <span className="av-app__chip">{d.extensao.nome}</span>}
                {d.descricao ? <span>{corte(d.descricao, 110)}</span> : <i className="av-app__falta">sem descrição</i>}
                {(d.cidade || d.hospedagem) && <em>{[d.cidade, d.hospedagem && `🛏 ${d.hospedagem}`].filter(Boolean).join(" · ")}</em>}
              </span>
            </li>
          ))}
        </ol>
        {v.passeios.length > 0 && <p className="av-app__mini">+ {v.passeios.length} passeio{v.passeios.length > 1 ? "s" : ""}/ingresso{v.passeios.length > 1 ? "s" : ""}</p>}
      </Bloco>

      <Bloco id="voos" titulo="Voos" vazio={v.voos.length === 0}>
        {c.aereo_incluso === false && meus.length === 0 && <p className="av-app__mini">Aéreo não incluso — o viajante vê os voos do grupo como referência.</p>}
        <ul className="av-app__voos">
          {v.voos.map((f, i) => (
            <li key={i} className={f.escopo === "meu" ? "av-app__voo--meu" : undefined}>
              <span className="av-app__voorota"><b>{f.origem ?? "—"}</b> → <b>{f.destino ?? "—"}</b></span>
              <span>{[f.trecho, f.companhia, f.numero].filter(Boolean).join(" · ")}</span>
              <em>{f.partida_texto ?? (f.partida_em ? formatDate(f.partida_em, "dd/MM HH:mm") : "sem horário")}{f.localizador ? ` · loc. ${f.localizador}` : ""}</em>
              {f.escopo === "meu" && <span className="av-app__chip">seu voo</span>}
            </li>
          ))}
        </ul>
      </Bloco>

      <Bloco id="hospedagem" titulo="Hospedagem" vazio={v.hospedagem.length === 0}>
        <ul className="av-app__lista">
          {v.hospedagem.map((h, i) => (
            <li key={i}>
              <b>{h.hotel ?? h.cidade ?? "Hotel"}{h.extensao ? ` · ${h.extensao.nome}` : ""}</b>
              <span>{h.check_in ? `${formatDate(h.check_in)} → ${formatDate(h.check_out)}` : <i className="av-app__falta">sem datas</i>}</span>
              {h.quarto && <span>Quarto {h.quarto.numero ?? "—"} · {h.quarto.tipo ?? ""}</span>}
              {h.divide_com.length > 0 && <em>Divide com {h.divide_com.join(", ")}</em>}
            </li>
          ))}
        </ul>
      </Bloco>

      <Bloco id="info" titulo="Informações e avisos" vazio={v.informacoes.length === 0 && v.avisos.length === 0}>
        <ul className="av-app__lista">
          {v.informacoes.map((x, i) => <li key={`i${i}`}><b>{x.titulo}</b><span>{corte(x.conteudo, 80)}</span></li>)}
          {v.avisos.map((x, i) => <li key={`a${i}`}><b>{x.titulo}</b><em>{x.tipo ?? "Aviso"}</em></li>)}
        </ul>
      </Bloco>

      <Bloco id="documentos" titulo="Documentos" vazio={v.documentos.length === 0}>
        <ul className="av-app__lista">
          {v.documentos.map((d) => (
            <li key={d.id}>
              <b>{d.descricao || d.nome || "Arquivo"}</b>
              <em>{d.fonte === "expedicao" && !d.meu ? "do grupo" : "seu"}{d.tipo ? ` · ${d.tipo}` : ""}</em>
              {/comprovante/i.test(d.tipo ?? "") && <span className="av-app__chip av-app__chip--warn">comprovante: pode ter valor</span>}
            </li>
          ))}
        </ul>
      </Bloco>

      <Bloco id="checklist" titulo="Seu checklist" vazio={!v.ficha && v.pendencias.length === 0}>
        {v.ficha && (
          <div className="av-app__ficha">
            <span>Ficha {v.ficha.pct}% preenchida</span>
            <span className="av-app__barra"><span style={{ width: `${Math.max(3, v.ficha.pct)}%` }} /></span>
            {v.ficha.itens.filter((i) => !i.ok).length > 0 && <em>Falta: {v.ficha.itens.filter((i) => !i.ok).map((i) => i.rotulo).join(", ")}</em>}
          </div>
        )}
        <ul className="av-app__lista">
          {v.pendencias.map((p) => (
            <li key={p.id}>
              <b>{p.situacao === "ok" ? "✓ " : "○ "}{p.tipo}</b>
              {p.descricao && <span>{corte(p.descricao, 80)}</span>}
              <em>{p.status}{p.bloqueia_embarque && p.situacao !== "ok" ? " · bloqueia embarque" : ""}</em>
            </li>
          ))}
        </ul>
      </Bloco>

      {(v.viajam_junto.length > 0 || contatos.length > 0) && (
        <section className="av-app__bloco">
          <h4>Quem está com você</h4>
          {v.viajam_junto.length > 0 && <p className="av-app__mini">{v.viajam_junto.map((j) => j.nome.split(/\s+/)[0]).join(", ")}</p>}
          {contatos.map((x, i) => <p key={i} className="av-app__mini">Fale com {x.nome}{x.whatsapp ? " · WhatsApp" : ""}</p>)}
        </section>
      )}
    </div>
  );
}
