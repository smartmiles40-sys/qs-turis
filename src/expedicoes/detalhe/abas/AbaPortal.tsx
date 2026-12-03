// Aba "ExpedAmigo" — editor do portal do viajante (app antigo:
// expedicoes/[id]/portal/PortalEditor.tsx + actions.ts). O que se preenche
// aqui aparece pro passageiro em /amigo, que continua no app antigo lendo ESTE
// banco — por isso as colunas e convenções são as mesmas (ver portal/dados.ts).
// Seções: liberar para todos (admin), voucher da hospedagem, extensões, roteiro
// dia a dia (fotos + passeios opcionais), voos de grupo, passeios e ingressos,
// informações do destino e avisos. Perfil só leitura vê só o aviso (como no antigo).
// 29/10 (Bruno): a aba se chama ExpedAmigo e virou ETAPAS (Acesso → Roteiro →
// Voos → Hospedagem → Passeios → Informações → Avisos → Líder), uma por vez, com
// "Copiar de outra expedição" (portal/copiar.ts). O formato dos dados é o
// contrato da futura API do portal: docs/API-EXPEDAMIGO.md.
// Antes (redesign 29/10, spec §3.2 Portal): no topo, a lista de status do que o
// passageiro/líder enxerga (acesso, roteiro, documentos do líder, voucher,
// extensões) com o botão que leva ao editor. "Liberar para todos" (admin) fica no
// topo, e os Documentos do líder (antes no Roteiro Líder) moram aqui.
import { useCallback, useEffect, useMemo, useState } from "react";
import type { PropsAba } from "../ExpedicaoDetalhe";
import { useExp } from "../../contexto";
import { Carregando, Selo } from "../../ui";
import { supabase } from "../../lib/banco";
import { ordenarVoosCronologico } from "../../lib/portal-voos";
import { formatDate } from "../../lib/utils";
import { linksEmLote } from "../../drive/arquivos";
import { IconeSvg } from "../../drive/icones";
import { carregarPortal, SEG_BASE, type ConteudoPortal } from "../../portal/dados";
import { Secao, type CampoPortal } from "../../portal/Secao";
import { VoucherAnexo, VoucherHospedagem } from "../../portal/Anexos";
import { RoteiroInline, type Par } from "../../portal/RoteiroInline";
import { LiberarTodos } from "../../portal/LiberarTodos";
import { CopiarDeOutra } from "../../portal/CopiarDeOutra";
import DocsLider from "../../roteiro-lider/DocsLider";
import { MARCADOR_DOC_LIDER } from "../../lib/constants";
import { Btn } from "@/components/ui";
import AtualizacoesViajante from "@/viagem-eventos/AtualizacoesViajante";
import type { EtapaEditor } from "../../lib/appViajante/secoes";

/**
 * 03/12: a aba do cockpit virou "App do viajante" (AbaApp.tsx). Este editor continua
 * sendo o MESMO — lá ele abre numa gaveta com `etapaFixa` (só o bloco daquela etapa,
 * sem o cabeçalho, a trilha de etapas e as atualizações, que a aba nova mostra).
 */
export default function AbaPortal({ exp, cockpit, etapaFixa, onMudouConteudo }: PropsAba & { etapaFixa?: EtapaEditor; onMudouConteudo?: () => void }) {
  const { somenteLeitura, avisar } = useExp();
  const [c, setC] = useState<ConteudoPortal | null>(null);
  const [docsLider, setDocsLider] = useState<number | null>(null);
  const [admin, setAdmin] = useState(false);
  const [links, setLinks] = useState<Record<string, string>>({});
  const [etapa, setEtapa] = useState<IdEtapa | null>(null);
  const [copiando, setCopiando] = useState(false);

  const carregar = useCallback(async () => {
    try { setC(await carregarPortal(exp.id)); onMudouConteudo?.(); }
    catch (e) { avisar(e instanceof Error ? e.message : "Erro ao carregar o portal", "erro"); }
  }, [exp.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!somenteLeitura) void carregar(); }, [carregar, somenteLeitura]);
  useEffect(() => { supabase.rpc("exp_eh_admin").then(({ data }) => setAdmin(Boolean(data))); }, []);
  // Quantos documentos do líder (mesma regra do DocsLider: sem passageiro + marcador).
  useEffect(() => {
    void supabase.from("arquivos").select("id", { count: "exact", head: true }).eq("expedicao_id", exp.id)
      .is("passageiro_id", null).eq("descricao", MARCADOR_DOC_LIDER)
      .then(({ count }) => setDocsLider(count ?? 0));
  }, [exp.id, c]);
  // ?secao=docs-lider → abre direto a etapa dos documentos do líder.
  const secao = cockpit?.secao ?? null;
  useEffect(() => { if (!etapaFixa && secao === "docs-lider") setEtapa("lider"); }, [secao, etapaFixa]);
  // 01/12 (Pronto pro app): ?secao=app-voos etc. → abre direto a etapa do ExpedAmigo.
  useEffect(() => {
    const m = secao?.match(/^app-(acesso|roteiro|voos|hospedagem|passeios|info|avisos)$/);
    if (m && !etapaFixa) setEtapa(m[1] as IdEtapa);
  }, [secao, etapaFixa]);

  // Miniaturas (fotos do roteiro e dos passeios opcionais).
  useEffect(() => {
    if (!c) return;
    const ids = [...c.fotos.map((f) => f.arquivo_id), ...c.passeiosOpcionais.map((p) => p.foto_arquivo_id)].filter(Boolean) as string[];
    const caminhos = ids.map((id) => c.arquivos.get(id)?.storage_path).filter((p): p is string => Boolean(p) && !links[p as string]);
    if (caminhos.length) linksEmLote(caminhos).then((m) => setLinks((s) => ({ ...s, ...m }))).catch(() => {});
  }, [c]); // eslint-disable-line react-hooks/exhaustive-deps

  const extensoes = c?.extensoes ?? [];
  const grupos = c?.grupos ?? [];
  const paresExtensao: Par[] = useMemo(() => [
    { value: "", label: "Grupo principal (todos veem)" },
    { value: SEG_BASE, label: "Só quem NÃO fez extensão (ex.: último dia / volta do grupo)" },
    ...extensoes.map((e) => ({ value: e.id, label: e.nome })),
  ], [extensoes]);
  const segmentoLabel = useCallback((ext: string | null, base: boolean) => {
    if (ext) return extensoes.find((e) => e.id === ext)?.nome ?? null;
    return base ? "Só quem não estende" : null;
  }, [extensoes]);
  const nomeGrupo = useMemo(() => new Map(grupos.map((g) => [g.id, g.nome])), [grupos]);

  const cabecalho = (
    <div>
      <h2 className="text-[15px] font-bold" style={{ color: "var(--ink)" }}>Portal do ExpedAmigo</h2>
      <p className="text-[12.5px] mt-0.5" style={{ color: "var(--ink3)" }}>O que você preencher aqui aparece para o passageiro em <span className="font-mono">/amigo</span>.</p>
    </div>
  );

  if (somenteLeitura) {
    return (
      <div className="space-y-3">
        {cabecalho}
        <div className="flex items-start gap-2 rounded-xl px-4 py-3 text-[13px]" style={{ background: "var(--warn-bg)", color: "var(--warn-ink)" }}>
          <IconeSvg nome="olho" /> <span>Modo leitura — a edição do conteúdo do ExpedAmigo fica disponível apenas para perfis de edição (admin/operação).</span>
        </div>
        <AtualizacoesViajante alvo={{ expedicaoId: exp.id }} podeEscrever={false} />
      </div>
    );
  }
  if (!c) return <Carregando />;

  const arq = (id: string | null | undefined) => (id ? c.arquivos.get(id) : undefined);
  const voosGrupo = ordenarVoosCronologico(c.voos.filter((v) => !v.passageiro_id));
  const voosIndividuais = c.voos.filter((v) => v.passageiro_id).length;
  const temGrupos = grupos.length >= 2;
  const temExtensoes = extensoes.length > 0;
  const badgeSeg = (ext: string | null, base: boolean) => {
    const s = segmentoLabel(ext, base);
    return s ? <span className="ml-1.5"><Selo tom="lista">{s}</Selo></span> : null;
  };
  const linha2 = (t: string) => <div className="text-[11.5px] truncate" style={{ color: "var(--ink3)" }}>{t}</div>;
  const ok = (t: string) => <span style={{ color: "#16A34A" }}> · {t} ✓</span>;
  const salveAntes = (o: string) => <p className="text-[12px]" style={{ color: "var(--ink3)" }}>Salve {o} primeiro para anexar.</p>;

  const camposVoo: CampoPortal[] = [
    { key: "trecho", label: "Trecho", type: "text", required: true, placeholder: "Ida / Volta / Interno" },
    { key: "companhia", label: "Companhia", type: "text" },
    { key: "numero_voo", label: "Nº do voo", type: "text" },
    { key: "localizador", label: "Localizador", type: "text" },
    { key: "origem", label: "Origem", type: "text", placeholder: "São Paulo (GRU)" },
    { key: "destino", label: "Destino", type: "text", placeholder: "Lima (LIM)" },
    { key: "partida", label: "Partida", type: "text", placeholder: "12/08/2026 23:50", dica: "Com dia/mês/ano o voo entra na ordem certa no portal." },
    { key: "chegada", label: "Chegada", type: "text", placeholder: "13/08/2026 03:10" },
    { key: "observacoes", label: "Observações", type: "textarea", full: true },
    ...(temGrupos ? [{ key: "grupo_id", label: "Voo de qual grupo?", type: "select" as const, full: true, opcoesPares: [{ value: "", label: "Todos os grupos" }, ...grupos.map((g) => ({ value: g.id, label: `Só ${g.nome}` }))] }] : []),
    ...(temExtensoes ? [{ key: "extensao_id", label: "Faz parte de", type: "select" as const, full: true, opcoesPares: paresExtensao }] : []),
  ];

  // ── Etapas (Bruno, 29/10: "preenchimento mais fácil") ──
  // Em vez de uma página comprida, o ExpedAmigo vira uma sequência de etapas:
  // cada uma mostra o que já está pronto e abre só o bloco dela. "Próxima" leva
  // à seguinte; o topo mostra o que falta.
  const pax = (cockpit?.resumo?.rooming.passageiros ?? []).filter((p) => p.status_reserva !== "Cancelado");
  const liberados = pax.filter((p) => p.liberado_expedamigo).length;
  const totalDias = cockpit?.info.totalDias ?? 0;
  const extComVoucher = c.extensoes.filter((e) => e.hospedagem_voucher_arquivo_id).length;
  const conta = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;
  const etapas: Etapa[] = [
    { id: "acesso", rotulo: "Acesso", detalhe: cockpit?.resumo ? `${liberados} de ${pax.length} passageiros liberados` : "carregando…",
      tom: pax.length && liberados === pax.length ? "ok" : "warn" },
    { id: "roteiro", rotulo: "Roteiro", detalhe: `${conta(c.roteiro.length, "dia", "dias")}${totalDias ? ` de ${totalDias}` : ""}`,
      tom: c.roteiro.length === 0 || (totalDias && c.roteiro.length < totalDias) ? "warn" : "ok" },
    { id: "voos", rotulo: "Voos", detalhe: conta(voosGrupo.length, "voo de grupo", "voos de grupo"), tom: voosGrupo.length ? "ok" : "warn" },
    { id: "hospedagem", rotulo: "Hospedagem", detalhe: `${c.hospedagemVoucherArquivoId ? "voucher anexado" : "sem voucher"}${c.extensoes.length ? ` · ${conta(c.extensoes.length, "extensão", "extensões")}` : ""}`,
      tom: c.hospedagemVoucherArquivoId && extComVoucher === c.extensoes.length ? "ok" : "warn" },
    { id: "passeios", rotulo: "Passeios", detalhe: c.passeios.length ? conta(c.passeios.length, "passeio", "passeios") : "nenhum (opcional)", tom: c.passeios.length ? "ok" : "info" },
    { id: "info", rotulo: "Informações", detalhe: conta(c.info.length, "bloco", "blocos"), tom: c.info.length ? "ok" : "warn" },
    { id: "avisos", rotulo: "Avisos", detalhe: conta(c.avisos.length, "aviso", "avisos"), tom: c.avisos.length ? "ok" : "warn" },
    ...(exp.tipo === "pacote" ? [] : [{ id: "lider" as const, rotulo: "Líder", detalhe: docsLider == null ? "carregando…" : conta(docsLider, "documento", "documentos"),
      tom: (docsLider ? "ok" : "warn") as Etapa["tom"] }]),
  ];
  const faltam = etapas.filter((e) => e.tom === "warn").length;
  const atual: IdEtapa = etapaFixa ?? etapa ?? etapas.find((e) => e.tom === "warn")?.id ?? "acesso";
  const embutido = Boolean(etapaFixa);
  const pos = etapas.findIndex((e) => e.id === atual);
  const ir = (id: IdEtapa) => { setEtapa(id); document.getElementById("ck-portal-topo")?.scrollIntoView({ behavior: "smooth", block: "start" }); };

  return (
    <div className="space-y-4" id={embutido ? undefined : "ck-portal-topo"}>
      {!embutido && <>
      <div className="flex items-start justify-between gap-3 flex-wrap">
        {cabecalho}
        <Btn onClick={() => setCopiando(true)} title="Trazer Informações, Avisos, Passeios, Extensões ou Roteiro de outra edição">Copiar de outra expedição</Btn>
      </div>

      <nav className="ea-etapas" aria-label="Etapas do ExpedAmigo">
        {etapas.map((e, n) => (
          <button key={e.id} type="button" className={`ea-etapa${e.id === atual ? " ea-etapa--on" : ""}`} aria-current={e.id === atual ? "step" : undefined} onClick={() => ir(e.id)}>
            <span className={`ea-etapa__n ea-etapa__n--${e.tom}`}>{e.tom === "ok" ? "✓" : n + 1}</span>
            <span className="ea-etapa__tx"><span className="ea-etapa__t">{e.rotulo}</span><span className="ea-etapa__d">{e.detalhe}</span></span>
          </button>
        ))}
      </nav>
      <p className="ck-nota" style={{ margin: 0 }}>{faltam ? `Falta${faltam > 1 ? "m" : ""} ${faltam} etapa${faltam > 1 ? "s" : ""}. ` : "Tudo preenchido. "}
        Dica: Informações e Avisos quase não mudam de uma edição pra outra — use "Copiar de outra expedição".</p>
      </>}

      {atual === "acesso" && <>
      <div id="ck-portal-acesso">
        {admin ? <LiberarTodos expedicaoId={exp.id} />
          : <p className="ck-nota" style={{ margin: 0 }}>Liberar o ExpedAmigo para todos é só para admin.</p>}
      </div>
      </>}
      {atual === "roteiro" && <>
      <div id="ck-portal-roteiro" />
      <RoteiroInline expedicaoId={exp.id} c={c} links={links} paresExtensao={paresExtensao} segmentoLabel={segmentoLabel} onMudou={carregar} />
      </>}
      {atual === "voos" && <>
      <Secao tabela="expedicao_voos" titulo="Voos de grupo" icone="aviao" expedicaoId={exp.id} onMudou={carregar}
        descricao="Voos da expedição (ida, volta, internos), em ordem cronológica."
        itens={voosGrupo} campos={camposVoo}
        anexos={(r) => [r.arquivo_id]}
        resumo={(r) => <>
          <div className="text-[13px] font-semibold" style={{ color: "var(--ink)" }}>
            {r.trecho}: {r.origem ?? "—"} → {r.destino ?? "—"}{r.arquivo_id && ok("voucher")}
            {r.grupo_id && nomeGrupo.get(r.grupo_id) && <span className="ml-1.5"><Selo tom="aviso">{nomeGrupo.get(r.grupo_id)}</Selo></span>}
            {badgeSeg(r.extensao_id, r.apenas_sem_extensao)}
          </div>
          {linha2([r.companhia, r.numero_voo, r.partida].filter(Boolean).join(" · ") || "sem detalhes")}
        </>}
        rodape={voosIndividuais > 0 ? <p className="mt-2 text-[11.5px]" style={{ color: "var(--ink3)" }}>
          + {voosIndividuais} voo(s) individual(is) de passageiros — esses ficam no perfil de cada passageiro (quem tem voo próprio vê só os dele no portal).</p> : undefined}
        extra={(item) => item ? <>
          <VoucherAnexo tabela="expedicao_voos" expedicaoId={exp.id} itemId={item.id}
            arquivoId={c.voos.find((v) => v.id === item.id)?.arquivo_id ?? null} arquivo={arq(c.voos.find((v) => v.id === item.id)?.arquivo_id)} onMudou={carregar} />
          {/* antigo adf9d1a (05/11): voucher de voo de GRUPO tem valores do grupo todo — o portal não mostra pro viajante. */}
          <p className="mt-1 text-[11px]" style={{ color: "var(--ink3)" }}>O voucher de voo de grupo fica só aqui (interno): o portal não mostra pro viajante, porque traz os valores do grupo.</p>
        </> : salveAntes("o voo")} />
      </>}
      {atual === "hospedagem" && <>
      <div id="ck-portal-voucher" />
      <VoucherHospedagem expedicaoId={exp.id} arquivoId={c.hospedagemVoucherArquivoId} arquivo={arq(c.hospedagemVoucherArquivoId)} onMudou={carregar} />

      <div id="ck-portal-extensoes" />
      <Secao tabela="extensoes" titulo="Extensões da viagem" icone="rota" expedicaoId={exp.id} onMudou={carregar}
        descricao="Dias extras que só um subgrupo faz (Mar Vermelho, Alexandria…). Depois marque quem contratou no perfil do passageiro, e amarre dias/voos à extensão."
        itens={c.extensoes}
        campos={[
          { key: "nome", label: "Nome da extensão", type: "text", required: true, full: true, placeholder: "Extensão Mar Vermelho — +3 dias" },
          { key: "descricao", label: "Descrição (aparece no topo da extensão no portal)", type: "textarea", full: true },
        ]}
        anexos={(r) => [r.hospedagem_voucher_arquivo_id]}
        resumo={(r) => <>
          <div className="text-[13px] font-semibold" style={{ color: "var(--ink)" }}>{r.nome}{r.hospedagem_voucher_arquivo_id && ok("hospedagem")}</div>
          {linha2(r.descricao ?? "Sem descrição")}
        </>}
        extra={(item) => {
          if (!item) return salveAntes("a extensão");
          const atual = c.extensoes.find((e) => e.id === item.id);
          return <VoucherAnexo tabela="extensoes" expedicaoId={exp.id} itemId={item.id} rotulo="Voucher da hospedagem" campo="hospedagem_voucher_arquivo_id"
            arquivoId={atual?.hospedagem_voucher_arquivo_id ?? null} arquivo={arq(atual?.hospedagem_voucher_arquivo_id)} onMudou={carregar} />;
        }} />
      </>}
      {atual === "passeios" && <>
      <Secao tabela="expedicao_passeios" titulo="Passeios e ingressos" icone="ticket" expedicaoId={exp.id} onMudou={carregar}
        descricao="Atividades, passeios e entradas."
        itens={c.passeios}
        campos={[
          { key: "nome", label: "Nome", type: "text", required: true, full: true },
          { key: "data", label: "Data", type: "date" },
          { key: "horario", label: "Horário", type: "text", placeholder: "06:00" },
          { key: "local", label: "Local", type: "text", full: true },
          { key: "observacoes", label: "Observações", type: "textarea", full: true },
        ]}
        anexos={(r) => [r.arquivo_id]}
        resumo={(r) => <>
          <div className="text-[13px] font-semibold" style={{ color: "var(--ink)" }}>{r.nome}{r.arquivo_id && ok("voucher")}</div>
          {linha2([r.data ? formatDate(r.data) : null, r.horario, r.local].filter(Boolean).join(" · ") || "sem detalhes")}
        </>}
        extra={(item) => item ? <VoucherAnexo tabela="expedicao_passeios" expedicaoId={exp.id} itemId={item.id}
          arquivoId={c.passeios.find((p) => p.id === item.id)?.arquivo_id ?? null} arquivo={arq(c.passeios.find((p) => p.id === item.id)?.arquivo_id)} onMudou={carregar} /> : salveAntes("o passeio")} />
      </>}
      {atual === "info" && <>
      <Secao tabela="expedicao_info" titulo="Informações do destino" icone="info" expedicaoId={exp.id} onMudou={carregar}
        descricao="Blocos de dicas: moeda, clima, tomadas, vistos…"
        itens={c.info}
        campos={[
          { key: "titulo", label: "Título", type: "text", required: true, full: true, placeholder: "Moeda e câmbio" },
          { key: "conteudo", label: "Conteúdo", type: "textarea", required: true, full: true },
        ]}
        anexos={(r) => [r.arquivo_id, r.arquivo_id_2]}
        resumo={(r) => <>
          <div className="text-[13px] font-semibold" style={{ color: "var(--ink)" }}>{r.titulo}{(r.arquivo_id || r.arquivo_id_2) && ok("PDF")}</div>
          {linha2(r.conteudo)}
        </>}
        extra={(item) => {
          if (!item) return salveAntes("a informação");
          const b = c.info.find((x) => x.id === item.id);
          return <>
            <VoucherAnexo tabela="expedicao_info" expedicaoId={exp.id} itemId={item.id} categoria="Outros" rotulo="PDF 1" campo="arquivo_id"
              arquivoId={b?.arquivo_id ?? null} arquivo={arq(b?.arquivo_id)} labelCampo="arquivo_label" labelValor={b?.arquivo_label ?? null} onMudou={carregar} />
            <VoucherAnexo tabela="expedicao_info" expedicaoId={exp.id} itemId={item.id} categoria="Outros" rotulo="PDF 2" campo="arquivo_id_2"
              arquivoId={b?.arquivo_id_2 ?? null} arquivo={arq(b?.arquivo_id_2)} labelCampo="arquivo_label_2" labelValor={b?.arquivo_label_2 ?? null} onMudou={carregar} />
          </>;
        }} />
      </>}
      {atual === "avisos" && <>
      <Secao tabela="expedicao_avisos" titulo="Avisos e boas práticas" icone="megafone" expedicaoId={exp.id} onMudou={carregar}
        descricao="Substitui o PDF: avisos, boas práticas e dicas da viagem."
        itens={c.avisos}
        campos={[
          { key: "tipo", label: "Tipo", type: "select", opcoes: ["Aviso", "Boa prática", "Dica"] },
          { key: "titulo", label: "Título", type: "text", required: true, full: true },
          { key: "conteudo", label: "Conteúdo", type: "textarea", required: true, full: true },
        ]}
        resumo={(r) => <>
          <div className="text-[13px] font-semibold" style={{ color: "var(--ink)" }}><span className="mr-1.5"><Selo>{r.tipo ?? "Aviso"}</Selo></span>{r.titulo}</div>
          {linha2(r.conteudo)}
        </>} />
      </>}
      {atual === "lider" && <>
      {exp.tipo !== "pacote" && <div id="ck-portal-docs-lider"><DocsLider expedicaoId={exp.id} /></div>}
      </>}

      {!embutido && <>
      <div className="flex justify-between gap-2">
        {pos > 0 ? <Btn onClick={() => ir(etapas[pos - 1].id)}>← {etapas[pos - 1].rotulo}</Btn> : <span />}
        {pos < etapas.length - 1 && <Btn variant="primary" onClick={() => ir(etapas[pos + 1].id)}>Próxima: {etapas[pos + 1].rotulo} →</Btn>}
      </div>

      {/* 0442: linha do tempo que o app do viajante lê (gatilhos + publicação manual) */}
      <AtualizacoesViajante alvo={{ expedicaoId: exp.id }} podeEscrever={!somenteLeitura} />

      <CopiarDeOutra aberto={copiando} onFechar={() => setCopiando(false)} destino={exp} temRoteiro={c.roteiro.length > 0} onCopiou={carregar} />
      </>}
    </div>
  );
}

type IdEtapa = EtapaEditor;
interface Etapa { id: IdEtapa; rotulo: string; detalhe: string; tom: "ok" | "warn" | "info" }
