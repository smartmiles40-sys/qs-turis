// src/expedicoes/detalhe/abas/AbaApp.tsx
// -----------------------------------------------------------------------------
// Aba "APP DO VIAJANTE" do cockpit (03/12/2026). Substitui a aba "ExpedAmigo"
// (mesmo id "portal" na rota, pra todo link antigo e todo "Resolver" da régua 0441
// continuar caindo aqui). Pedido do Bruno: o Operacional faz TODAS as alterações do
// app dentro do QS, de forma fácil e visual — sem caçar onde se edita cada coisa.
//
//   ┌ Selo "Pronto pro app" + o que falta ────────────────────────────────────┐
//   │ Ver como (passageiros    │ Prévia em moldura   │ Seções do app, cada uma │
//   │ + se já entrou no app)   │ de celular          │ com ✓ ½ ✗ e "Editar"    │
//   └ Atualizações da viagem (publicar + linha do tempo, lidos/não lidos) ────┘
//
// "Editar" abre o editor QUE JÁ EXISTE: a etapa do antigo ExpedAmigo numa gaveta
// (AbaPortal com etapaFixa — roteiro, voos, voucher/extensões, passeios, informações,
// avisos, acesso), a Logística › Rooming, os Arquivos, ou a ficha do passageiro
// escolhido no "ver como". A prévia recarrega sozinha quando algo muda.
// Regras puras: lib/appViajante/secoes.ts. Leituras: lib/appViajante/dados.ts (0484).
// O app NÃO mostra valores (decisão 01/12) — a prévia vem do mesmo contrato.
// 07/12: a coluna do meio tem duas prévias — "ExpedAmigo" (padrão: a tela de VERDADE do
// portal que o viajante usa hoje, desenhada dentro do QS — expedamigo/PreviaExpedAmigo.tsx)
// e "App novo" (a moldura de celular de antes). "Ampliar" abre o ExpedAmigo em tela grande.
// -----------------------------------------------------------------------------
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Btn } from "@/components/ui";
import AtualizacoesViajante, { type LeituraEventos } from "@/viagem-eventos/AtualizacoesViajante";
import type { PropsAba } from "../ExpedicaoDetalhe";
import { useExp } from "../../contexto";
import { Gaveta, useAoVivo } from "../../ui";
import { carregarProntidaoApp } from "../../lib/prontidaoAppDados";
import type { ProntidaoApp } from "../../lib/prontidaoApp";
import { SeloApp } from "../../prontoApp/SeloApp";
import { CopiarDeOutra } from "../../portal/CopiarDeOutra";
import { carregarAcessos, carregarLidos, carregarPrevia, contarAtualizacoes } from "../../lib/appViajante/dados";
import {
  contarDocsPrevia, etapaDaSecao, montarSecoes, paxDoApp, resumoSecoes, situacaoAcesso, ROTULO_STATUS, SIMBOLO_STATUS,
  type AcaoSecao, type AcessoPax, type EtapaEditor, type IdSecaoApp, type SecaoApp,
} from "../../lib/appViajante/secoes";
import PreviaCelular, { type EstadoPrevia } from "../../appViajante/PreviaCelular";
import AbaPortal from "./AbaPortal";
import "../../appViajante/appViajante.css";

// 07/12 (Bruno): a prévia do ExpedAmigo (o portal que o viajante usa hoje) DENTRO do QS,
// sem abrir outro site. Carrega sob demanda (traz as telas do portal junto).
const PreviaExpedAmigo = lazy(() => import("../../expedamigo/PreviaExpedAmigo"));
type ModoPrevia = "expedamigo" | "app";
const CHAVE_MODO = "qs-exp-previa-modo";

const TITULO_ETAPA: Record<EtapaEditor, string> = {
  acesso: "Acesso ao app", roteiro: "Roteiro dia a dia", voos: "Voos do grupo", hospedagem: "Voucher da hospedagem e extensões",
  passeios: "Passeios e ingressos", info: "Informações do destino", avisos: "Avisos e boas práticas", lider: "Documentos do líder",
};

export default function AbaApp({ exp, cockpit }: PropsAba) {
  const { somenteLeitura, ir } = useExp();
  const pacote = exp.tipo === "pacote";
  const [prontidao, setProntidao] = useState<ProntidaoApp | null>(null);
  const [acessos, setAcessos] = useState<Map<string, AcessoPax> | null>(null);
  const [leitura, setLeitura] = useState<LeituraEventos | null>(null);
  const [nAtualizacoes, setNAtualizacoes] = useState<number | null>(null);
  const [verComo, setVerComo] = useState<string | null>(null);
  const [previa, setPrevia] = useState<EstadoPrevia>({ tipo: "carregando" });
  const [gaveta, setGaveta] = useState<EtapaEditor | null>(null);
  const [foco, setFoco] = useState<{ secao: IdSecaoApp; n: number } | null>(null);
  const [abrirPublicar, setAbrirPublicar] = useState(0);
  const [copiando, setCopiando] = useState(false);
  const refAtualizacoes = useRef<HTMLDivElement>(null);
  const [modoPrevia, setModoPrevia] = useState<ModoPrevia>(() => {
    try { return localStorage.getItem(CHAVE_MODO) === "app" ? "app" : "expedamigo"; } catch { return "expedamigo"; }
  });
  const trocarModo = (m: ModoPrevia) => { setModoPrevia(m); try { localStorage.setItem(CHAVE_MODO, m); } catch { /* modo privado */ } };
  const [previaGrande, setPreviaGrande] = useState(false);

  const pax = useMemo(() => paxDoApp(cockpit?.resumo?.rooming.passageiros ?? []), [cockpit?.resumo]);
  useEffect(() => { if (!verComo && pax.length) setVerComo(pax[0].id); }, [pax, verComo]);

  // ── leituras ──
  const carregarGeral = useCallback(async () => {
    const [p, a, l, n] = await Promise.all([
      carregarProntidaoApp(exp.id).catch(() => null),
      carregarAcessos(exp.id),
      carregarLidos(exp.id),
      contarAtualizacoes(exp.id),
    ]);
    setProntidao(p);
    setAcessos(a.ok ? new Map((a.dados ?? []).map((x) => [x.passageiro_id, x])) : null);
    setNAtualizacoes(n);
    setLeitura(l.ok ? { porEvento: new Map((l.dados ?? []).map((x) => [x.evento_id, { lidos: x.lidos, passageiros: x.passageiros }])), total: null } : null);
  }, [exp.id]);
  const carregarPreviaAtual = useCallback(async () => {
    if (!verComo) { setPrevia(pax.length || !cockpit?.resumo ? { tipo: "carregando" } : { tipo: "sem-pax" }); return; }
    const r = await carregarPrevia(verComo);
    if (r.ok) setPrevia(r.dados ? { tipo: "ok", previa: r.dados } : { tipo: "erro", msg: "passageiro não encontrado" });
    else setPrevia(r.semFuncao ? { tipo: "sem-funcao" } : { tipo: "erro", msg: r.erro });
  }, [verComo, pax.length, cockpit?.resumo]);
  useEffect(() => { void carregarGeral(); }, [carregarGeral]);
  useEffect(() => { void carregarPreviaAtual(); }, [carregarPreviaAtual]);
  const recarregar = useCallback(() => { void carregarGeral(); void carregarPreviaAtual(); }, [carregarGeral, carregarPreviaAtual]);
  useAoVivo([
    { tabela: "expedicoes", filtro: `id=eq.${exp.id}` },
    { tabela: "passageiros", filtro: `expedicao_id=eq.${exp.id}` },
    { tabela: "roteiro_dias", filtro: `expedicao_id=eq.${exp.id}` },
    { tabela: "expedicao_voos", filtro: `expedicao_id=eq.${exp.id}` },
    { tabela: "expedicao_info", filtro: `expedicao_id=eq.${exp.id}` },
    { tabela: "expedicao_avisos", filtro: `expedicao_id=eq.${exp.id}` },
    { tabela: "expedicao_passeios", filtro: `expedicao_id=eq.${exp.id}` },
    { tabela: "quartos", filtro: `expedicao_id=eq.${exp.id}` },
    { tabela: "arquivos", filtro: `expedicao_id=eq.${exp.id}` },
    { tabela: "viagem_eventos", filtro: `expedicao_id=eq.${exp.id}` },
  ], recarregar, 1200);

  // ── rota: ?secao=app-voos / docs-lider (Resolver da régua, links antigos) → abre a gaveta ──
  const secaoRota = cockpit?.secao ?? null;
  useEffect(() => {
    const e = etapaDaSecao(secaoRota);
    if (e && !somenteLeitura) setGaveta(e);
  }, [secaoRota, somenteLeitura]);
  const fecharGaveta = () => {
    setGaveta(null);
    if (secaoRota) cockpit?.irAba("portal", null);
    recarregar();
  };

  // ── seções ──
  const previaOk = previa.tipo === "ok" ? previa.previa : null;
  const secoes = useMemo(() => montarSecoes({
    prontidao, pacote,
    previa: previaOk ? contarDocsPrevia(previaOk.documentos) : null,
    atualizacoes: nAtualizacoes,
  }), [prontidao, pacote, previaOk, nAtualizacoes]);
  const resumo = resumoSecoes(secoes);
  const leituraComTotal = useMemo(() => (leitura ? { ...leitura, total: pax.length || null } : null), [leitura, pax.length]);

  const executar = (a: AcaoSecao) => {
    switch (a.tipo) {
      case "gaveta": setGaveta(a.etapa); return;
      case "aba": cockpit?.irAba(a.aba, (a.secao as never) ?? null); return;
      case "passageiro":
        if (verComo) ir(pacote ? "pacotes" : "expedicoes", `${exp.id}/passageiros/pax/${verComo}`);
        else cockpit?.irAba("passageiros");
        return;
      case "atualizacoes":
        setAbrirPublicar((n) => n + 1);
        refAtualizacoes.current?.scrollIntoView({ behavior: "smooth", block: "start" });
        return;
    }
  };
  const focar = (s: SecaoApp) => setFoco((f) => ({ secao: s.id, n: (f?.n ?? 0) + 1 }));
  const agora = new Date();
  const paxSel = pax.find((p) => p.id === verComo) ?? null;
  const nomeSel = paxSel?.nome_completo?.split(/\s+/)[0] ?? "o passageiro";

  return (
    <div className="av">
      <header className="av-topo">
        <div className="av-topo__tx">
          <h2>App do viajante</h2>
          <p>Tudo que o viajante vê no app — à esquerda como ele vê, à direita onde se edita cada parte. O app não mostra valores.</p>
        </div>
        {!somenteLeitura && <Btn onClick={() => setCopiando(true)} title="Trazer Informações, Avisos, Passeios, Extensões ou Roteiro de outra edição">Copiar de outra expedição</Btn>}
      </header>

      <section className="av-pronto" aria-label="Pronto pro app">
        <div className="av-pronto__l">
          {prontidao ? <SeloApp p={prontidao} /> : <span className="pa-selo">App …</span>}
          <span className="av-pronto__t">
            <b>{resumo.contam ? `${resumo.completas} de ${resumo.contam} seções completas` : "Calculando…"}</b>
            {prontidao?.abre_vazio && <span className="av-pronto__vazio">Hoje o app abriria sem {prontidao.vazios.join(", ")}.</span>}
          </span>
        </div>
        {resumo.faltas.length > 0 && (
          <ul className="av-pronto__faltas" aria-label="O que falta">
            {resumo.faltas.slice(0, 6).map((f, i) => {
              const s = secoes.find((x) => x.id === f.secao);
              const acao = s?.acoes[0];
              return (
                <li key={i}>
                  <button type="button" disabled={somenteLeitura || !acao} onClick={() => { if (s) focar(s); if (acao) executar(acao); }}>
                    <em>{s?.rotulo}:</em> {f.texto}
                  </button>
                </li>
              );
            })}
            {resumo.faltas.length > 6 && <li className="av-pronto__mais">+ {resumo.faltas.length - 6} nas seções abaixo</li>}
          </ul>
        )}
      </section>

      <div className={`av-grade${modoPrevia === "expedamigo" ? " av-grade--amigo" : ""}`}>
        <aside className="av-pax" aria-label="Ver como">
          <h3>Ver como</h3>
          <p className="av-nota">Escolha um passageiro pra ver o quarto, o voo próprio e o checklist dele.</p>
          {!acessos && <p className="av-nota">Acesso ao app: só “liberado” (falta a 0484 pra saber quem entrou).</p>}
          <ul role="listbox" aria-label="Passageiros">
            {pax.map((p) => {
              const s = situacaoAcesso(acessos?.get(p.id), Boolean(p.liberado_expedamigo), agora);
              return (
                <li key={p.id} role="option" aria-selected={p.id === verComo}>
                  <button type="button" onClick={() => setVerComo(p.id)} className={p.id === verComo ? "av-pax__on" : undefined}>
                    <span className="av-pax__n">{p.nome_completo || "(sem nome)"}{p.tipo === "Líder" && <em> · líder</em>}</span>
                    <span className={`av-ac av-ac--${s.tom}`}>{s.texto}</span>
                  </button>
                </li>
              );
            })}
            {!pax.length && <li className="av-nota">{cockpit?.resumo ? "Nenhum passageiro confirmado." : "Carregando…"}</li>}
          </ul>
        </aside>

        <div className="av-meio">
          <div className="pv-ea__modo" role="group" aria-label="Qual prévia">
            <button type="button" aria-pressed={modoPrevia === "expedamigo"} onClick={() => trocarModo("expedamigo")} title="O portal que o viajante usa hoje (sistema-expedicoes)">ExpedAmigo</button>
            <button type="button" aria-pressed={modoPrevia === "app"} onClick={() => trocarModo("app")} title="O app novo do viajante (em construção)">App novo</button>
          </div>
          {modoPrevia === "app" ? <PreviaCelular estado={previa} foco={foco} /> : verComo ? (
            <Suspense fallback={<p className="av-nota">Carregando a prévia do ExpedAmigo…</p>}>
              <PreviaExpedAmigo key={verComo} passageiroId={verComo} altura={690} onAbrirGrande={() => setPreviaGrande(true)} />
            </Suspense>
          ) : <p className="av-nota">{pax.length || !cockpit?.resumo ? "Carregando…" : "Nenhum passageiro confirmado ou pré-reservado pra “ver como”."}</p>}
        </div>

        <section className="av-secoes" aria-label="Seções do app">
          <h3>Seções do app{paxSel ? <span className="av-nota"> · vendo como {nomeSel}</span> : null}</h3>
          <ol>
            {secoes.map((s) => (
              <li key={s.id} className={`av-sec av-sec--${s.status}`}>
                <button type="button" className="av-sec__cab" onClick={() => focar(s)} title="Mostrar na prévia">
                  <span className="av-sec__st" aria-label={ROTULO_STATUS[s.status]}>{SIMBOLO_STATUS[s.status]}</span>
                  <span className="av-sec__tx">
                    <b>{s.rotulo}</b>
                    <span>{s.descricao}</span>
                  </span>
                  <span className="av-sec__res">{s.resumo}{s.pct != null && s.status !== "ok" ? ` · ${s.pct}%` : ""}</span>
                </button>
                {s.faltas.length > 0 && <ul className="av-sec__faltas">{s.faltas.map((f, i) => <li key={i}>{f}</li>)}</ul>}
                {!somenteLeitura && (
                  <div className="av-sec__acoes">
                    {s.acoes.map((a, i) => (
                      <Btn key={i} size="sm" variant={i === 0 ? "primary" : "secondary"} onClick={() => { focar(s); executar(a); }}
                        disabled={a.tipo === "passageiro" && !verComo}>
                        {a.tipo === "passageiro" && paxSel ? `${a.rotulo.replace(/ \(.*\)$/, "")} de ${nomeSel}` : a.rotulo}
                      </Btn>
                    ))}
                  </div>
                )}
              </li>
            ))}
          </ol>
        </section>
      </div>

      <div ref={refAtualizacoes} style={{ scrollMarginTop: 12 }}>
        <AtualizacoesViajante alvo={{ expedicaoId: exp.id }} podeEscrever={!somenteLeitura} leitura={leituraComTotal}
          abrirSinal={abrirPublicar} onMudou={recarregar} />
      </div>

      <Gaveta aberta={gaveta !== null} titulo={gaveta ? TITULO_ETAPA[gaveta] : ""} largura={760} onFechar={fecharGaveta}
        subtitulo="O que você salvar aqui aparece no app — a prévia atualiza sozinha.">
        {gaveta && <AbaPortal exp={exp} sub={[]} onMudou={() => undefined} cockpit={cockpit} etapaFixa={gaveta} onMudouConteudo={() => void carregarPreviaAtual()} />}
      </Gaveta>

      <Gaveta aberta={previaGrande && !!verComo} titulo={`ExpedAmigo como ${nomeSel} vê`} largura={1320} onFechar={() => setPreviaGrande(false)}
        subtitulo="A mesma tela do portal, com os dados de agora. Só leitura.">
        {previaGrande && verComo && (
          <Suspense fallback={<p className="av-nota">Carregando…</p>}>
            <PreviaExpedAmigo key={`g-${verComo}`} passageiroId={verComo} dispositivo="computador" altura={Math.max(520, Math.round(window.innerHeight * 0.72))} />
          </Suspense>
        )}
      </Gaveta>

      {copiando && (
        <CopiarDeOutra aberto={copiando} onFechar={() => setCopiando(false)} destino={exp}
          temRoteiro={(prontidao?.fatos?.roteiro_total ?? 0) > 0 || (previaOk?.roteiro.length ?? 0) > 0}
          onCopiou={recarregar} />
      )}
    </div>
  );
}
