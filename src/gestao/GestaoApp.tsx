// src/gestao/GestaoApp.tsx
// -----------------------------------------------------------------------------
// PAINEL DE GESTÃO — todos os setores numa tela (Bruno, 27/10/2026: "temos que
// fazer um painel de gestão para todos os setores").
//
// 24/12/2026 (Everton): a 1ª tela virou o MAPA VIVO (./MapaVivo) — os fluxos do
// Agente Pro se interligando ao vivo. Os blocos de números por setor e as tabelas
// de quem fez o quê saíram; "Precisa de atenção hoje" ficou embaixo do mapa.
// Só admin e gestor (./acesso). Abre pelo seletor de setor, no endereço #gestao,
// e usa a mesma sidebar dos setores (AppShell). Três partes:
//   1. "Precisa de atenção hoje": alertas que se calculam sozinhos, cada um com
//      o botão que leva à tela onde se resolve;
//   2. um bloco por setor com os números do período (hoje, 7 dias, mês);
//   3. quem fez o quê no SDR e no Closer.
// Cada setor só aparece pra quem enxerga aquele setor (o banco esconderia as
// linhas e o painel mostraria zero de mentira). Os números saem de ./dados.
// -----------------------------------------------------------------------------
import { useCallback, useEffect, useMemo, useState } from "react";
import { setoresDe, useQsAuth } from "@/contexts/QsAuthContext";
import AppShell from "@/components/ui/AppShell";
import { Button, ListRow, Page } from "@/components/ui";
import { Icon } from "@/components/ui/icons";
import SinoDeAvisos from "@/avisos/SinoDeAvisos";
import { comercialDividido } from "@/area/CascaDeArea";
import type { Setor } from "@/components/sdr/types";
import { sairDaGestao } from "./acesso";
import MapaVivo from "./MapaVivo";
import { ALERTAS, NOME_SETOR_GESTAO, type Alerta, type SetorGestao } from "./dados";

const SETOR_DO_BLOCO: Record<SetorGestao, Setor> = {
  sdr: "comercial", closer: "comercial", rel: "relacionamento", fin: "financeiro", ops: "operacional",
};
const COR_DO_BLOCO: Record<SetorGestao, string> = {
  sdr: "var(--sector-comercial)", closer: "var(--sector-comercial)", rel: "var(--sector-relacionamento)",
  fin: "var(--sector-financeiro)", ops: "var(--sector-operacoes)",
};

const irPara = (hash: string) => { window.location.hash = hash; };

export default function GestaoApp() {
  const { currentUser, area } = useQsAuth();
  // Chave em texto: setoresDe devolve um array novo a cada render e o efeito dos
  // alertas rodaria sem parar.
  const chaveSetores = setoresDe(currentUser).join(",");
  const setores = useMemo(() => chaveSetores.split(",").filter(Boolean) as Setor[], [chaveSetores]);
  const ve = useCallback((s: SetorGestao) => setores.includes(SETOR_DO_BLOCO[s]), [setores]);

  if (!currentUser) return null;
  return (
    <AppShell setor={area} naGestao groups={[{ items: [{ id: "inicio", label: "Mapa vivo", icon: Icon.grafico }] }]}
      active="inicio" onNavigate={() => window.scrollTo(0, 0)} notifications={<SinoDeAvisos />}
      comercial={comercialDividido(currentUser, "sdr")} onBeforeSwitch={sairDaGestao}>
      <Page wide>
        <MapaVivo />
        <Atencao rodada={0} ve={ve} />
      </Page>
    </AppShell>
  );
}

// ── Precisa de atenção hoje ──────────────────────────────────────────────────
type EstadoAlerta = Alerta | { id: string; setor: SetorGestao; carregando: true };

function Atencao({ rodada, ve }: { rodada: number; ve: (s: SetorGestao) => boolean }) {
  const lista = useMemo(() => ALERTAS.filter((a) => ve(a.setor)), [ve]);
  const [estado, setEstado] = useState<EstadoAlerta[]>([]);
  useEffect(() => {
    let vivo = true;
    setEstado(lista.map((a, i) => ({ id: `c${i}`, setor: a.setor, carregando: true as const })));
    lista.forEach((a, i) => {
      a.carregar()
        .catch((e: unknown): Alerta => ({ id: `e${i}`, setor: a.setor, titulo: "Um dos alertas não carregou", n: null, tom: "warn", erro: e instanceof Error ? e.message : "erro" }))
        .then((r) => { if (vivo) setEstado((s) => s.map((x, j) => (j === i ? r : x))); });
    });
    return () => { vivo = false; };
  }, [lista, rodada]);

  const prontos = estado.filter((x): x is Alerta => !("carregando" in x));
  const carregando = estado.length - prontos.length;
  const acesos = prontos.filter((a) => (a.n ?? 0) > 0)
    .sort((a, b) => (a.tom === b.tom ? 0 : a.tom === "danger" ? -1 : 1));
  const problemas = prontos.filter((a) => a.erro || a.semDados);
  const emDia = prontos.filter((a) => a.n === 0);

  return (
    <section aria-labelledby="g-atencao" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <h2 id="g-atencao" style={{ margin: 0, fontSize: 17, fontWeight: 600 }}>Precisa de atenção hoje</h2>
      <div className="qs-card" style={{ overflow: "hidden" }}>
        {acesos.map((a) => (
          <ListRow key={a.id} tone={a.tom}
            title={<><span className={`qs-num qs-tone-${a.tom}`} style={{ marginRight: 8 }}>{a.n?.toLocaleString("pt-BR")}</span>{a.titulo}</>}
            meta={<><SetorTag s={a.setor} />{a.detalhe ? ` · ${a.detalhe}` : ""}</>}
            action={a.link ? <Button size="sm" onClick={() => irPara(a.link!)}>{a.linkRotulo ?? "Abrir"}</Button> : undefined} />
        ))}
        {problemas.map((a) => (
          <ListRow key={a.id} tone="text" title={a.titulo}
            meta={<><SetorTag s={a.setor} /> · {a.semDados ? `sem dados ainda: ${a.semDados}` : `não carregou (${a.erro})`}</>} />
        ))}
        {Array.from({ length: carregando }).map((_, i) => (
          <div key={`sk${i}`} className="qs-row" aria-hidden><div className="animate-pulse rounded" style={{ height: 32, flex: 1, background: "var(--surface-2)" }} /></div>
        ))}
        {!carregando && !acesos.length && !problemas.length && (
          <ListRow tone="ok" title="Nada pedindo atenção agora" meta="Todos os alertas abaixo estão zerados." />
        )}
      </div>
      {emDia.length > 0 && (
        <p className="qs-label" style={{ margin: 0 }}>
          Em dia: {emDia.map((a) => a.titulo.charAt(0).toLowerCase() + a.titulo.slice(1)).join("; ")}.
        </p>
      )}
      {carregando > 0 && <span className="sr-only" role="status">Carregando alertas</span>}
    </section>
  );
}

function SetorTag({ s }: { s: SetorGestao }) {
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
      <span className="qs-dot" style={{ background: COR_DO_BLOCO[s] }} aria-hidden />{NOME_SETOR_GESTAO[s]}
    </span>
  );
}
