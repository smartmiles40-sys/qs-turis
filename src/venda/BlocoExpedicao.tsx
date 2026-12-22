// src/venda/BlocoExpedicao.tsx
// -----------------------------------------------------------------------------
// O item EXPEDIÇÃO da venda (0214). Regras do Bruno (28/10):
//   • só dá pra vender expedição COM VAGA (vagas = pax_planejados − pagantes
//     ativos). Lotada aparece, mas trava: "peça pro Operacional abrir vaga";
//   • quem viaja: o comprador e quem vai junto, cada um com o SEU valor
//     (sem aéreo é outro valor) e quanto já pagou;
//   • quarto: tipo e com quem divide. Se a outra pessoa também está comprando
//     (aqui ou numa venda anterior), as vendas ficam ligadas e o quarto já
//     nasce montado pro Ops (passageiros.quarto_par_id).
// O valor do item é a soma dos valores de quem viaja.
//
// Bruno 09/11: o Operacional cadastra o preço da tabela COM aéreo
// (preco_venda_brl) e SEM aéreo (preco_sem_aereo_brl, 0220); o closer pode
// ajustar. A tela sugere o da tabela conforme "aéreo incluso", mostra os dois
// valores do Operacional e marca quando o valor foi ajustado. Cada acompanhante
// tem, opcional e recolhido, o que o contrato e o Ops vão precisar: vínculo com
// o comprador, CPF, nascimento, e-mail e, se menor, quem assina por ele(a)
// (DadosDoViajante — o mesmo dos outros itens; a família vira qs_venda_pessoas, 0351).
//
// Sprint final (11/11): vagas livres PRA ESTA VENDA = vagas da expedição + quem
// já é desta venda (tem linha em passageiros) — reabrir em expedição quase
// lotada não trava mais. 0368: "Reservar vaga" com o espelho ligado (fila
// exp_venda_pax_pendentes) também ocupa vaga; a etiqueta mostra quantas
// "reservadas aguardando a troca do sistema".
//
// 27/11 (0426): expedição com turmas (grupos_expedicao: G1/G2… com datas e lugares
// próprios) → "Qual turma?" no item (dados.grupo_id; as datas do item viram as da
// turma) e, se alguém vai em outra, "Turma desta pessoa" no cartão dela.
//
// 02/12 (Bruno): busca na hora no QS e no Bitrix em cada acompanhante (BuscaNoCartao)
// e o vínculo com qualquer pessoa da venda, não só o comprador (DadosDoViajante → CampoVinculo, 0445).
// -----------------------------------------------------------------------------
import { useEffect, useMemo, useState } from "react";
import { Aviso, Botao, Campo, Entrada, Etiqueta } from "@/rel/ui";
import { QUARTOS_EXPEDICAO } from "@/propostas/lib";
import type { ItemVenda } from "@/closer/vendaItens";
import { brl, dataBr } from "@/closer/lib";
import { lerValor, passageirosAtivos, passageirosParaQuarto, viajanteNovo, type ExpedicaoVaga, type GrupoExpedicao, type PaxParaQuarto, type Viajante } from "./api";
import { CONDICOES_VENDA, ROTULO_CONDICAO, condicaoDe, limparVinculosDe, mostrarValor, precoTabela, sugerirValor, temPreco, trocarCondicao, trocarPessoaNaLista, valorAjustado } from "./vendaRegras";
import DadosDoViajante from "./DadosDoViajante";
import { BuscaNoCartao } from "./BuscaPessoa";
import { acompanhanteDaSugestao } from "./buscaPessoaRegras";
import { alguemJaNaExpedicao, jaOcupamVaga, pessoasQueOcupamVaga, textoNaFila, type PaxAtivo } from "./vendaFinal";

const MESES = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
const mesAno = (iso: string | null) => (iso ? `${MESES[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}` : "");
/** "G1 — 22/08 a 30/08 · 3 de 12 lugares" */
const rotuloTurma = (g: GrupoExpedicao) =>
  `${g.nome}${g.data_embarque ? ` — ${dataBr(g.data_embarque)}${g.data_retorno ? ` a ${dataBr(g.data_retorno)}` : ""}` : ""}${g.pax_planejados ? ` · ${g.ocupados} de ${g.pax_planejados} lugares` : g.ocupados ? ` · ${g.ocupados} já vendidos` : ""}`;

export default function BlocoExpedicao({ item, viajantes, expedicoes, carregandoExp, nomeComprador, onItem, onViajantes, podeAbrirVaga, podeAjustarPreco,
  vendaId = null, compradorClienteId = null, internacional = false, onAtivos }: {
  item: ItemVenda;
  viajantes: Viajante[];
  expedicoes: ExpedicaoVaga[] | null;
  carregandoExp: boolean;
  nomeComprador: string;
  onItem: (p: Partial<ItemVenda>) => void;
  onViajantes: (v: Viajante[]) => void;
  /** Ops vê o atalho pra tela de vagas. */
  podeAbrirVaga?: boolean;
  /** 01/12 (0439): só o Operacional muda o valor da tabela. */
  podeAjustarPreco?: boolean;
  /** 30/11: a venda gravada e a ficha de quem comprou — quem já está ativo na expedição não conta contra a vaga. */
  vendaId?: string | null;
  compradorClienteId?: string | null;
  /** 30/11: viagem internacional (passaporte de cada um). */
  internacional?: boolean;
  /** 30/11: a lista de quem já está ativo (a tela usa na conferência de vagas). */
  onAtivos?: (expedicaoId: string, ativos: PaxAtivo[]) => void;
}) {
  const expId = item.dados.expedicao_id ?? "";
  const exp = expedicoes?.find((e) => e.id === expId) ?? null;
  const [jaNaExp, setJaNaExp] = useState<PaxParaQuarto[]>([]);
  // 30/11 (exp_passageiros_ativos): quem já está ativo nesta expedição (Bitrix ou outra venda).
  const [ativos, setAtivos] = useState<PaxAtivo[]>([]);
  // Expedições LOTADAS em que alguém desta venda já está: não travam no seletor.
  const [lotadasComGente, setLotadasComGente] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!expId) { setJaNaExp([]); setAtivos([]); return; }
    let vivo = true;
    void passageirosParaQuarto(expId).then((l) => vivo && setJaNaExp(l));
    void passageirosAtivos(expId).then((l) => { if (!vivo) return; setAtivos(l); onAtivos?.(expId, l); });
    return () => { vivo = false; };
  }, [expId]); // eslint-disable-line react-hooks/exhaustive-deps

  const idsDaVenda = [compradorClienteId, ...viajantes.filter((v) => !v.comprador).map((v) => v.cliente_id)].filter((x): x is string => !!x);
  const chaveIds = idsDaVenda.join(",");
  useEffect(() => {
    if (!expedicoes || !idsDaVenda.length) return;
    const lotadas = expedicoes.filter((e) => e.vagas <= 0 && e.id !== expId);
    if (!lotadas.length || lotadas.length > 30) return;
    let vivo = true;
    void Promise.all(lotadas.map(async (e) => (alguemJaNaExpedicao(idsDaVenda, await passageirosAtivos(e.id)) ? e.id : null)))
      .then((ids) => vivo && setLotadasComGente(new Set(ids.filter((x): x is string => !!x))));
    return () => { vivo = false; };
  }, [expedicoes, chaveIds]); // eslint-disable-line react-hooks/exhaustive-deps

  // 30/11: quem já está na lista da expedição (sem ser desta venda) entra com o valor que já tem lá, não o de tabela.
  useEffect(() => {
    if (!ativos.length || !exp) return;
    const porCliente = new Map(ativos.filter((a) => a.cliente_id && a.venda_id !== vendaId && a.valor_contratado_brl != null).map((a) => [a.cliente_id as string, a]));
    let mudou = false;
    const novos = viajantes.map((v) => {
      const cid = v.comprador ? compradorClienteId ?? v.cliente_id : v.cliente_id;
      const a = cid ? porCliente.get(cid) : undefined;
      if (!a || v.passageiro_id) return v;
      const atual = lerValor(v.valor_contratado);
      const tab = precoTabela(exp, v.aereo_incluso);
      if (atual != null && !(tab != null && Math.abs(atual - tab) < 0.01)) return v;   // valor digitado à mão fica
      if (atual != null && Math.abs(atual - Number(a.valor_contratado_brl)) < 0.01) return v;
      mudou = true;
      return { ...v, valor_contratado: mostrarValor(a.valor_contratado_brl) };
    });
    if (mudou) onViajantes(novos);
  }, [ativos, exp?.id, compradorClienteId]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Quem já está na lista desta expedição e ainda não está nesta venda (pra escolher como acompanhante). */
  const daLista = ativos.filter((a) => a.cliente_id && a.cliente_id !== compradorClienteId && a.venda_id !== vendaId
    && !viajantes.some((v) => v.cliente_id === a.cliente_id));
  function escolherDaLista(passageiroId: string) {
    const a = ativos.find((x) => x.passageiro_id === passageiroId);
    if (!a) return;
    const n = viajanteNovo(false, a.nome);
    onViajantes([...viajantes, {
      ...n, cliente_id: a.cliente_id, cpf: a.cpf ?? "",
      // Valor = o que já está na expedição (o banco só troca se vier diferente). Nunca o de tabela.
      valor_contratado: a.valor_contratado_brl != null ? mostrarValor(a.valor_contratado_brl) : "",
    }]);
  }

  // Valor do item = soma de quem viaja.
  const soma = useMemo(() => Math.round(viajantes.reduce((s, v) => s + (lerValor(v.valor_contratado) ?? 0), 0) * 100) / 100, [viajantes]);
  useEffect(() => { if ((item.valor ?? 0) !== soma) onItem({ valor: soma }); }, [soma]); // eslint-disable-line react-hooks/exhaustive-deps

  function escolher(e: ExpedicaoVaga | null) {
    if (!e) { onItem({ dados: { ...item.dados, expedicao_id: "", grupo_id: "", grupo: "" } }); return; }
    const trocou = e.id !== expId;
    // 12/11: trocou a expedição → o nome automático acompanha (antes ficava "Islândia" com a Tailândia escolhida).
    // Nome digitado à mão (diferente do automático da expedição anterior) fica.
    const automaticoAnterior = item.dados.expedicao ? `Expedição ${item.dados.expedicao}` : "";
    const nomeAtual = (item.nome || "").trim();
    // Sem o nome da anterior guardado (rascunho velho), "Expedição …" também conta como automático.
    const trocarNome = !nomeAtual || nomeAtual === automaticoAnterior || (!item.dados.expedicao && /^Expedição /.test(nomeAtual));
    onItem({
      nome: trocarNome ? `Expedição ${e.nome}` : item.nome,
      // Mesma expedição com turma já escolhida: as datas continuam as da turma.
      data_inicio: (!trocou && e.grupos?.find((g) => g.id === item.dados.grupo_id)?.data_embarque) || (e.data_embarque ?? ""),
      data_fim: (!trocou && e.grupos?.find((g) => g.id === item.dados.grupo_id)?.data_retorno) || (e.data_retorno ?? ""),
      // Trocou de expedição: a turma da anterior não vale mais (a mesma expedição mantém).
      dados: { ...item.dados, expedicao_id: e.id, expedicao: e.nome, codigo: e.codigo, edicao: mesAno(e.data_embarque),
        ...(trocou ? { grupo_id: "", grupo: "" } : {}) },
    });
    // Sugere o preço de tabela (com ou sem aéreo) pra quem ainda não tem valor.
    onViajantes(viajantes.map((v) => ({
      ...v, ...(v.valor_contratado ? {} : { valor_contratado: sugerirValor(v, e) }), ...(trocou ? { grupo_id: "" } : {}),
    })));
  }

  // ── Turma (0426) ──
  const grupos = exp?.grupos ?? [];
  const grupoId = item.dados.grupo_id ?? "";
  const turma = grupos.find((g) => g.id === grupoId) ?? null;
  function escolherTurma(id: string) {
    const g = grupos.find((x) => x.id === id) ?? null;
    onItem({
      // As datas do item seguem a turma (sem turma: as da expedição).
      data_inicio: (g?.data_embarque ?? exp?.data_embarque) ?? "", data_fim: (g?.data_retorno ?? exp?.data_retorno) ?? "",
      dados: { ...item.dados, grupo_id: g?.id ?? "", grupo: g?.nome ?? "", edicao: mesAno(g?.data_embarque ?? exp?.data_embarque ?? null) },
    });
    // Quem tinha escolhido justamente essa turma "à parte" volta pra "a mesma da venda".
    if (g && viajantes.some((v) => v.grupo_id === g.id)) onViajantes(viajantes.map((v) => (v.grupo_id === g.id ? { ...v, grupo_id: "" } : v)));
  }
  // Turma que sumiu da lista (apagada pelo Ops): limpa pra não dar 'grupo-invalido'.
  useEffect(() => {
    if (!exp || !exp.grupos) return;
    if (grupoId && !grupos.some((g) => g.id === grupoId)) onItem({ dados: { ...item.dados, grupo_id: "", grupo: "" } });
    if (viajantes.some((v) => v.grupo_id && !grupos.some((g) => g.id === v.grupo_id))) {
      onViajantes(viajantes.map((v) => (v.grupo_id && !grupos.some((g) => g.id === v.grupo_id) ? { ...v, grupo_id: "" } : v)));
    }
  }, [exp?.id, grupos.length]); // eslint-disable-line react-hooks/exhaustive-deps

  // 26/11: a expedição veio marcada do contrato (só o id) → completa nome, datas e
  // valor de tabela sozinha, como se o vendedor tivesse escolhido na lista.
  useEffect(() => {
    if (exp && !item.dados.expedicao) escolher(exp);
  }, [exp?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const mudar = (chave: string, p: Partial<Viajante>) => onViajantes(viajantes.map((v) => (v.chave === chave ? { ...v, ...p } : v)));
  // Quem já é desta venda já ocupa a vaga dele: não conta contra ela mesma.
  // 0368: o banco diz quantos (inclusive quem ainda espera na fila do espelho, sem passageiro_id).
  const proprios = exp?.desta_venda != null ? exp.desta_venda : jaOcupamVaga(viajantes);
  const naFila = textoNaFila(exp?.na_fila);
  const livres = exp ? exp.vagas + proprios : 0;
  // 30/11: quem já é passageiro ativo da expedição (mesma ficha) não ocupa outra vaga.
  const precisam = pessoasQueOcupamVaga(viajantes, ativos, compradorClienteId, vendaId);
  const jaNaLista = viajantes.length - precisam;
  const lotada = exp && livres <= 0 && precisam > 0;
  const faltaVaga = exp && precisam > livres;

  return (
    <div className="space-y-4">
      <Campo rotulo="Qual expedição? *" dica="Só dá pra vender as que têm vaga.">
        <select className="rel-input" value={expId} disabled={carregandoExp}
          onChange={(ev) => escolher(expedicoes?.find((x) => x.id === ev.target.value) ?? null)}>
          <option value="">{carregandoExp ? "Carregando…" : "Escolha a expedição e a data…"}</option>
          {(expedicoes ?? []).map((e) => (
            <option key={e.id} value={e.id} disabled={e.vagas <= 0 && e.id !== expId && !lotadasComGente.has(e.id)}>
              {e.nome} — {dataBr(e.data_embarque)} · {e.vagas > 0 ? `${e.vagas} vaga${e.vagas > 1 ? "s" : ""}` : lotadasComGente.has(e.id) ? "LOTADA (o cliente já está nela)" : "LOTADA"}
            </option>
          ))}
        </select>
      </Campo>
      {expedicoes && !expedicoes.some((e) => e.vagas > 0) && !exp && !carregandoExp && (
        <Aviso>Nenhuma expedição com vaga agora. Peça pro <b>Operacional abrir vaga</b> (menu Operações › Subir venda › Vagas).</Aviso>
      )}
      {exp && (
        <p className="text-[12.5px] flex flex-wrap gap-1.5 items-center" style={{ color: "var(--ink3)" }}>
          <Etiqueta tom={exp.vagas > 2 ? "rel" : "aviso"}>{exp.vagas} de {exp.pax_planejados} vagas livres{proprios ? ` (+ ${proprios} já desta venda)` : ""}</Etiqueta>
          {jaNaLista > 0 && <Etiqueta tom="neutro">{jaNaLista} já na lista da expedição (não ocupa vaga nova)</Etiqueta>}
          {naFila && <Etiqueta tom="neutro">{naFila}</Etiqueta>}
          {exp.codigo} · embarque {dataBr(exp.data_embarque)}{exp.data_retorno ? ` · volta ${dataBr(exp.data_retorno)}` : ""}
          {temPreco(exp)
            ? ` · tabela do Operacional: ${CONDICOES_VENDA.map((c) => `${c.rotulo.toLowerCase()} ${precoTabela(exp, c.id) != null ? brl(precoTabela(exp, c.id)!) : "—"}`).join(" · ")}`
            : ""}
        </p>
      )}
      {/* 01/12 (Bruno: "puxar os valores automáticos"): com a tabela cadastrada, o valor de cada
          pessoa já vem preenchido. Sem ela, não tem de onde puxar — avisa à vista. */}
      {exp && !temPreco(exp) && (
        <Aviso tom={podeAjustarPreco ? undefined : "erro"}>O <b>Operacional ainda não precificou</b> {exp.nome}.{" "}
          {podeAjustarPreco
            ? <>Cadastre os preços (padrão, fechamento em call, sem aéreo e sem aéreo + call) na expedição, <b>aba Financeiro</b> — sem eles o comercial não consegue subir a venda.</>
            : <>Sem o preço não dá pra subir a venda: peça pro Operacional cadastrar os preços (padrão, fechamento em call, sem aéreo e sem aéreo + call) na expedição, <b>aba Financeiro</b>.</>}
        </Aviso>
      )}
      {exp && grupos.length > 0 && (
        <Campo rotulo="Qual turma?" dica={grupos.length > 1
          ? "Esta expedição tem mais de uma turma (datas próprias). O passageiro já nasce na turma certa pro Operacional."
          : "A turma desta expedição."}>
          <select className="rel-input" value={grupoId} onChange={(ev) => escolherTurma(ev.target.value)}>
            <option value="">{grupos.length > 1 ? "Escolha a turma…" : "Sem turma (o Operacional define)"}</option>
            {grupos.map((g) => <option key={g.id} value={g.id}>{rotuloTurma(g)}</option>)}
          </select>
        </Campo>
      )}
      {exp && grupos.length > 1 && !turma && (
        <Aviso>Escolha a turma. Sem ela, o Operacional precisa colocar cada passageiro na turma depois.</Aviso>
      )}
      {(lotada || faltaVaga) && (
        <Aviso tom="erro">
          {lotada ? "Esta expedição está lotada." : `Só ${livres} vaga${livres === 1 ? "" : "s"} pra esta venda e ${precisam} pessoa${precisam === 1 ? "" : "s"} precisa${precisam === 1 ? "" : "m"} de vaga.`}{" "}
          <b>Peça pro Operacional abrir vaga</b> antes de fechar.{podeAbrirVaga ? " (Você é do Ops: abra em Subir venda › Vagas.)" : ""}
        </Aviso>
      )}

      {/* ── Quem viaja ── */}
      <div className="space-y-3">
        {viajantes.map((v, n) => {
          const outros = viajantes.filter((x) => x.chave !== v.chave);
          const cond = condicaoDe(v);
          const tab = precoTabela(exp, cond);
          const travado = !!exp && !podeAjustarPreco;
          const ajustado = valorAjustado(v, exp);
          return (
            <div key={v.chave} className="rounded-xl p-3" style={{ border: "1px solid var(--line)", background: "var(--bg, transparent)" }}>
              <div className="flex items-center gap-2 mb-2">
                <span className="text-[13.5px] font-bold flex-1" style={{ color: "var(--ink)" }}>
                  {v.comprador ? `${nomeComprador || "Quem comprou"} (comprador)` : `Acompanhante ${n}`}
                </span>
                {!v.comprador && <Botao variante="fantasma" onClick={() => onViajantes(limparVinculosDe(viajantes.filter((x) => x.chave !== v.chave).map((x) => ({ ...x, divide: x.divide === `v:${v.chave}` ? "" : x.divide, responsavel: x.responsavel === v.chave ? "" : x.responsavel }))))}>Tirar</Botao>}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {!v.comprador && <>
                  <BuscaNoCartao temNome={!!v.nome.trim()} clienteId={v.cliente_id} bitrixContatoId={v.extras?.bitrix_contato_id}
                    ocultarClientes={[compradorClienteId, ...viajantes.filter((x) => x.chave !== v.chave).map((x) => x.cliente_id)]}
                    onEscolher={(s) => onViajantes(trocarPessoaNaLista(viajantes, v.chave, acompanhanteDaSugestao(s)))} />
                  <Campo rotulo="Nome completo *"><Entrada value={v.nome} onChange={(e) => mudar(v.chave, { nome: e.target.value })} /></Campo>
                  <Campo rotulo="WhatsApp" dica="Ajuda a achar a ficha dela."><Entrada inputMode="tel" value={v.telefone} onChange={(e) => mudar(v.chave, { telefone: e.target.value })} /></Campo>
                </>}
                <Campo rotulo="Valor que esta pessoa paga *"
                  dica={!exp ? "Preço dela." : tab == null
                    ? <span style={{ color: "var(--err-ink)" }}>O Operacional não cadastrou o preço "{ROTULO_CONDICAO[cond]}" desta expedição. Escolha outro preço ou peça pra cadastrar.</span>
                    : podeAjustarPreco ? `Tabela: ${brl(tab)} (${ROTULO_CONDICAO[cond]}). Você é do Operacional: pode ajustar.`
                    : `Vem da tabela do Operacional (${ROTULO_CONDICAO[cond]}). Valor diferente, só o Operacional ajusta.`}>
                  <div className="flex items-center gap-2">
                    <Entrada inputMode="decimal" placeholder="R$ 0,00" value={v.valor_contratado} readOnly={travado} aria-readonly={travado}
                      onChange={(e) => { if (!travado) mudar(v.chave, { valor_contratado: e.target.value }); }}
                      title={travado ? "O valor vem da tabela do Operacional" : undefined}
                      style={{ ...(ajustado ? { borderColor: "var(--aviso, #d97706)" } : {}), ...(travado ? { background: "var(--card2)", cursor: "not-allowed" } : {}) }} />
                    {ajustado === true && (
                      <span className="shrink-0 flex items-center gap-1">
                        <Etiqueta tom="aviso">Ajustado</Etiqueta>
                        {tab != null && (
                          <button type="button" className="text-[12px] font-semibold underline" style={{ color: "var(--rel-ink)" }}
                            title={`Voltar pro valor do Operacional (${brl(tab)})`} onClick={() => mudar(v.chave, { valor_contratado: mostrarValor(tab) })}>
                            tabela
                          </button>
                        )}
                      </span>
                    )}
                    {ajustado === false && <span className="shrink-0"><Etiqueta tom="rel">Tabela</Etiqueta></span>}
                  </div>
                </Campo>
                <Campo rotulo="Já pagou" dica="Entrada/sinal já recebido. Pode ficar 0.">
                  <Entrada inputMode="decimal" placeholder="R$ 0,00" value={v.valor_pago} onChange={(e) => mudar(v.chave, { valor_pago: e.target.value })} />
                </Campo>
                {/* 22/12: saiu da tabela → tem de dizer por quê. Vai pro passageiros.condicao_obs,
                    que a jornada do cliente já mostra como "Condição especial: …". */}
                {ajustado === true && (
                  <div className="sm:col-span-2">
                    <Campo rotulo="Por que o valor saiu da tabela? *"
                      dica={tab == null ? undefined : `Tabela: ${brl(tab)} (${ROTULO_CONDICAO[cond]}). Fica registrado na ficha da pessoa.`}>
                      <Entrada value={v.condicao_obs ?? ""} placeholder="Ex.: desconto de indicação, cortesia acordada"
                        onChange={(e) => mudar(v.chave, { condicao_obs: e.target.value })}
                        style={!String(v.condicao_obs ?? "").trim() ? { borderColor: "var(--err-ink)" } : undefined} />
                    </Campo>
                  </div>
                )}
                <div className="sm:col-span-2">
                <Campo rotulo="Qual preço? *" dica="Os preços são do Operacional. Escolha o que foi ofertado pra esta pessoa.">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {CONDICOES_VENDA.map((c) => {
                      const on = cond === c.id;
                      const pc = precoTabela(exp, c.id);
                      return (
                        <button key={c.id} type="button" aria-pressed={on}
                          onClick={() => onViajantes(viajantes.map((x) => (x.chave === v.chave ? trocarCondicao(x, c.id, exp) : x)))}
                          className="rounded-lg px-3 py-2 text-left"
                          style={{ border: `2px solid ${on ? "var(--rel)" : "var(--line)"}`, background: on ? "var(--rel-soft)" : "var(--card)", color: "var(--ink)" }}>
                          <span className="block text-[13px] font-semibold">{on && <span aria-hidden>✓ </span>}{c.rotulo}</span>
                          <span className="block text-[12.5px]" style={{ color: pc != null ? "var(--ink2)" : "var(--ink3)" }}>{pc != null ? brl(pc) : "não cadastrado"}</span>
                        </button>
                      );
                    })}
                  </div>
                  {cond === "expedamigo" && <p className="text-[12px] mt-1" style={{ color: "var(--ink3)" }}>Está como ExpedAmigo (definido pelo Operacional).</p>}
                </Campo>
                </div>
                <Campo rotulo="Quarto *">
                  <select className="rel-input" value={v.quarto_desejado} onChange={(e) => mudar(v.chave, { quarto_desejado: e.target.value })}>
                    {["", ...QUARTOS_EXPEDICAO].map((o) => <option key={o} value={o}>{o || "Escolha…"}</option>)}
                  </select>
                </Campo>
                <div className="sm:col-span-2">
                  <Campo rotulo="Divide o quarto com" dica="Se a outra pessoa também comprou, o quarto já nasce montado pro Operacional.">
                    <select className="rel-input" value={v.divide} onChange={(e) => mudar(v.chave, { divide: e.target.value })}>
                      <option value="">Ninguém / ainda não sabe</option>
                      {outros.length > 0 && <optgroup label="Nesta venda">
                        {outros.map((o) => <option key={o.chave} value={`v:${o.chave}`}>{o.comprador ? nomeComprador || "Comprador" : o.nome || "Acompanhante sem nome"}</option>)}
                      </optgroup>}
                      {jaNaExp.length > 0 && <optgroup label="Já comprou esta expedição">
                        {jaNaExp.map((p) => <option key={p.id} value={`p:${p.id}`} disabled={p.tem_par}>{p.nome}{p.tem_par ? " (já tem par)" : ""}</option>)}
                      </optgroup>}
                      <option value="t">Outra pessoa (só escrever o nome)</option>
                    </select>
                  </Campo>
                  {v.divide === "t" && (
                    <div className="mt-2"><Entrada placeholder="Nome de quem divide" value={v.divide_nome} onChange={(e) => mudar(v.chave, { divide_nome: e.target.value })} /></div>
                  )}
                </div>
                {grupos.length > 1 && (
                  <div className="sm:col-span-2">
                    <Campo rotulo="Turma desta pessoa" dica="Só se ela for numa turma diferente do resto da venda.">
                      <select className="rel-input" value={v.grupo_id ?? ""} onChange={(e) => mudar(v.chave, { grupo_id: e.target.value })}>
                        <option value="">{turma ? `A mesma da venda (${turma.nome})` : "A mesma da venda"}</option>
                        {grupos.filter((g) => g.id !== grupoId).map((g) => <option key={g.id} value={g.id}>{rotuloTurma(g)}</option>)}
                      </select>
                    </Campo>
                  </div>
                )}
                <DadosDoViajante v={v} viajantes={viajantes} nomeComprador={nomeComprador} dataViagem={exp?.data_embarque}
                  internacional={internacional} onMudar={(p) => mudar(v.chave, p)} />
              </div>
            </div>
          );
        })}
        <button type="button" className="text-[13px] font-semibold" style={{ color: "var(--rel-ink)" }}
          onClick={() => { const n = viajanteNovo(false); onViajantes([...viajantes, { ...n, valor_contratado: sugerirValor(n, exp) }]); }}>
          + Vai acompanhado? Adicionar quem viaja junto
        </button>
        {daLista.length > 0 && (
          <Campo rotulo="Já está na lista desta expedição — escolher"
            dica="A pessoa já é passageira (veio do Bitrix ou de outra venda): entra nesta venda com a ficha e o valor que já tem, sem ocupar vaga nova.">
            <select className="rel-input" value="" onChange={(e) => { if (e.target.value) escolherDaLista(e.target.value); }}>
              <option value="">Escolha quem vai junto…</option>
              {daLista.map((a) => (
                <option key={a.passageiro_id} value={a.passageiro_id}>
                  {a.nome}{a.valor_contratado_brl != null ? ` — ${brl(a.valor_contratado_brl)}` : ""}{a.status ? ` (${a.status})` : ""}
                </option>
              ))}
            </select>
          </Campo>
        )}
        <p className="text-[13px] font-semibold" style={{ color: "var(--ink)" }}>Valor da expedição nesta venda: {brl(soma)}</p>
      </div>
    </div>
  );
}
