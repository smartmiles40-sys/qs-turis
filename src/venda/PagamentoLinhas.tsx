// src/venda/PagamentoLinhas.tsx
// -----------------------------------------------------------------------------
// PAGAMENTO EM LINHAS (sprint final, 11/11/2026 — docs/SUBIR-VENDA-FINAL.md):
// cada linha = forma, valor, data e nº de parcelas. Embaixo, "Soma R$ X = Total
// R$ Y ✓" ou a diferença em vermelho. Regras puras: ./vendaFinal.
//
// 01/12 (Bruno): só 6 formas — Pix entrada, Pix, Crédito, Crédito recorrente, Link de
// pagamento, Transferência bancária — em BOTÕES à vista (o select escondia). "Outra forma
// de pagamento" virou botão grande (o link de texto ninguém via). Tudo isto vai pro
// Financeiro (Vendas reservadas / contas a receber), com o que cada forma pede.
// -----------------------------------------------------------------------------
import { useEffect, useState } from "react";
import { Botao, Campo, Entrada } from "@/rel/ui";
import {
  AJUDA_FORMA, FORMAS_LINHA, PAGA_TODOS, ROTULO_FORMA, brl, conferirPagamento, formaLegada, linhaVazia, pagadorDaLinha, problemaDaLinha, problemasDePessoas,
  type FormaNova, type LinhaPagamento, type PessoaDoPagamento,
} from "./vendaFinal";
import { lerValor, mostrarValor, normNome } from "./vendaRegras";
import GerarPixVenda, { type ContextoPix } from "./GerarPixVenda";
import AnexarComprovante, { type ComprovantesDoRef } from "./GerarComprovanteVenda";
import { excluirLinkQs, gerarLinkQs, textoVencimento, type LinkQs } from "./GerarLinkVenda";
import { marcaDoLink } from "./juntarLinks";
import { DocumentoDeOutraFicha, cpfValido, salvarPessoa, soDigitos } from "@/clientes/cadastro/api";
import JuntarFichas from "@/clientes/cadastro/JuntarFichas";
import EscolhaPagador, { PAGADOR_PF, pagadorDosLinks, problemaPj, type Pagador } from "./Pagador";
import PagamentoDoLinkMp from "./PagamentoDoLinkMp";
import { ehLinhaMp, semTextoMp, taxaMpDaLinha, textoDaLinha, type Simulacao } from "./simuladorMp";

/** 15/12: links de cartão do Card/venda — o que já foi gerado aparece na linha; sem link, gera ali mesmo. */
export interface LinksDaVenda { ref: string; setor: "closer" | "rel" | "ops"; cliente: string; /** 16/12: o que está comprando (vai no link). */ produto?: string; /** CPF de quem compra: obrigatório pra gerar (14/12). */ cpf: string; lista: LinkQs[]; onNovo: (l: LinkQs) => void;
  /** 15/12: ficha de quem compra — sem CPF, digita na linha e grava NELA (cadastro único). */
  clienteId?: string | null; onCpf?: (cpf: string) => void;
  /** 16/12: link excluído/atualizado (o mesmo id, com o status novo). */
  onAtualizado?: (l: LinkQs) => void }

const NOME_GW = { pagarme: "Pagar.me", asaas: "Asaas" } as const;
function LinkDaLinha({ linha, links, pagador, pessoas, onMarcar }: { linha: LinhaPagamento; links: LinksDaVenda; pagador: Pagador; pessoas: PessoaDoPagamento[]; onMarcar: (obs: string) => void }) {
  const [gerando, setGerando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [copiado, setCopiado] = useState(false);
  const [cpfNovo, setCpfNovo] = useState("");
  const [repetida, setRepetida] = useState(false);
  const recorrente = linha.forma === "credito_recorrente";
  const total = lerValor(linha.valor) ?? 0;
  const n = Math.max(1, Math.floor(Number(linha.parcelas) || 1));
  const ligado = links.lista.find((k) => linha.obs.includes(marcaDoLink(k.id)) && k.status !== "cancelado" && k.status !== "expirado");
  // 16/12 (Everton): excluir/trocar o link aqui também (Operacional), igual ao painel do Comercial e do Relacionamento.
  async function excluir(trocar: boolean) {
    if (!ligado) return;
    const gw = NOME_GW[ligado.gateway];
    const txt = trocar
      ? `Excluir este link (${gw}) para gerar outro? O link atual para de funcionar na hora — avise o cliente para usar só o novo.`
      : `Excluir este link (${gw})? Ele para de funcionar na hora, no ${gw} e aqui.`;
    if (!window.confirm(txt)) return;
    setGerando(true); setErro(null);
    try {
      const k = await excluirLinkQs(ligado.id);
      links.onAtualizado?.(k);
      onMarcar(linha.obs.replace(marcaDoLink(ligado.id), "").replace(/\s*·\s*$/, "").replace(/^\s*·\s*/, "").replace(/·\s*·/g, "·").trim());
    } catch (e) { setErro((e as Error).message); }
    finally { setGerando(false); }
  }
  if (ligado) {
    const st0 = ligado.status === "pago" ? `pago${ligado.pagador_nome ? ` · ${ligado.pagador_nome}` : ""}` : "aguardando pagamento";
    return (
      <div className="mt-2 rounded-lg px-3 py-2 text-[12.5px] flex flex-wrap items-center gap-2" style={{ background: "var(--rel-soft)", color: "var(--rel-ink)" }}>
        <span aria-hidden>🔗</span>
        <b>Link {NOME_GW[ligado.gateway]} já gerado</b>
        <span>{ligado.modo === "recorrente" ? `${brl(Number(ligado.valor))}/mês · ${ligado.parcelas} meses` : `${brl(Number(ligado.valor))} · até ${ligado.parcelas}x`}{ligado.pagador_tipo === "PJ" ? ` · PJ ${ligado.cliente_nome ?? ""}` : ""} · {st0}{(() => { const v = textoVencimento(ligado); return v ? ` · ${v.t}` : ""; })()}</span>
        <span className="flex-1" />
        <button type="button" className="underline" onClick={async () => { try { await navigator.clipboard.writeText(ligado.url); setCopiado(true); setTimeout(() => setCopiado(false), 2500); } catch { /* sem permissão */ } }}>{copiado ? "copiado ✓" : "copiar link"}</button>
        <a className="underline" href={ligado.url} target="_blank" rel="noreferrer">abrir</a>
        {ligado.status === "aberto" && <>
          <button type="button" className="underline" disabled={gerando} onClick={() => void excluir(true)}>trocar link</button>
          <button type="button" className="underline" style={{ color: "var(--danger)" }} disabled={gerando} onClick={() => void excluir(false)}>{gerando ? "excluindo…" : "excluir"}</button>
        </>}
        {erro && <p className="w-full text-[12px]" style={{ color: "var(--err-ink)" }}>{erro}</p>}
      </div>
    );
  }
  const max = recorrente ? 24 : 12;
  const min = recorrente ? 2 : 1;
  const porMes = recorrente ? Math.round((total / n) * 100) / 100 : 0;
  // 22/12: o link sai no nome e no CPF de QUEM PAGA esta linha — não no do comprador.
  // Linha sem pessoa, "um paga por todos" ou venda de uma pessoa só → o comprador, como antes.
  const quemPaga = pagadorDaLinha(linha, pessoas, { nome: links.cliente, valor: null, cpf: links.cpf });
  const cpf = String(quemPaga.cpf ?? "").replace(/\D/g, "");
  const outroPagador = normNome(quemPaga.nome) !== normNome(links.cliente);
  const pj = pagador.tipo === "PJ";
  // 16/12: link no CNPJ da empresa (PJ) não precisa do CPF do cliente.
  const semCpf = !pj && cpf.length !== 11;
  const ondeOCpf = outroPagador
    ? `Preencha o CPF de ${quemPaga.nome} (em Quem viaja junto) pra gerar o link — ele fica no nome e CPF de quem paga esta linha.`
    : "Preencha o CPF de quem compra (em Quem comprou) pra gerar o link — o link fica no nome e CPF do cliente.";
  const problema = problemaPj(pagador) ?? (semCpf ? `${ondeOCpf} Se quem paga é uma empresa, escolha Empresa (CNPJ) acima.` : null) ?? (!(total >= 5) ? "Coloque o valor da linha pra gerar o link." : !linha.data ? "Coloque a data da linha (até quando o cliente paga) pra gerar o link." : n > max || n < min ? (recorrente ? "Recorrente: de 2 a 24 meses (campo Parcelas)." : "Pagar.me: até 12 parcelas.") : null);
  async function gerar() {
    if (problema) { setErro(problema); return; }
    setGerando(true); setErro(null);
    try {
      const k = await gerarLinkQs({ gateway: recorrente ? "asaas" : "pagarme", valor: recorrente ? porMes : total, parcelas: n, ref: links.ref, setor: links.setor, cliente: quemPaga.nome, cpf, vencimento: linha.data, descricao: links.produto || undefined, pagador });
      links.onNovo(k);
      onMarcar(linha.obs.trim() ? `${linha.obs.trim()} · ${marcaDoLink(k.id)}` : marcaDoLink(k.id));
    } catch (e) { setErro((e as Error).message); }
    finally { setGerando(false); }
  }
  // Sem CPF e com ficha: digita aqui uma vez e grava na ficha (venda, contrato e link leem dela).
  async function gravarCpf() {
    const c = soDigitos(cpfNovo);
    if (!cpfValido(c)) { setErro("CPF inválido. Confira os 11 números."); return; }
    setGerando(true); setErro(null);
    try { await salvarPessoa(links.clienteId!, { cpf: c }); links.onCpf?.(c); setCpfNovo(""); }
    catch (e) { if (e instanceof DocumentoDeOutraFicha) setRepetida(true); setErro((e as Error).message || "Não gravou o CPF."); }
    finally { setGerando(false); }
  }
  // 22/12: esse atalho grava na ficha de QUEM COMPRA (links.clienteId). Se a linha é de outra
  // pessoa, gravar aqui poria o CPF dela na ficha errada — então só aparece pro comprador.
  if (semCpf && links.clienteId && links.onCpf && !outroPagador) {
    return (
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <span className="text-[12.5px]" style={{ color: "var(--ink2)" }}>O link sai no CPF de quem compra, e a ficha está <b style={{ color: "var(--err-ink)" }}>sem CPF</b>:</span>
        <input className="rel-input" style={{ maxWidth: 160 }} inputMode="numeric" placeholder="000.000.000-00" aria-label="CPF de quem compra"
          value={cpfNovo} onChange={(e) => setCpfNovo(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void gravarCpf(); }} />
        <Botao variante="primario" disabled={gerando || !cpfNovo.trim()} onClick={() => void gravarCpf()}>{gerando ? "Gravando…" : "Gravar CPF na ficha"}</Botao>
        {erro && <p className="w-full text-[12px]" style={{ color: "var(--err-ink)" }}>{erro}</p>}
        {repetida && <JuntarFichas clienteId={links.clienteId} documento={{ cpf: soDigitos(cpfNovo) }} onFechar={() => setRepetida(false)}
          onJuntou={() => { setRepetida(false); void gravarCpf(); }} />}
      </div>
    );
  }
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <Botao variante="primario" disabled={gerando || semCpf} onClick={() => void gerar()}>
        {gerando ? "Gerando…" : recorrente ? `Gerar link Asaas · ${n}x de ${brl(porMes)}/mês` : `Gerar link Pagar.me · até ${n}x de ${brl(total)}`}
      </Botao>
      <span className="text-[12px]" style={{ color: "var(--ink3)" }}>
        {pagador.tipo === "PJ" ? (problemaPj(pagador) ? <b style={{ color: "var(--err-ink)" }}>{problemaPj(pagador)}</b> : recorrente ? `Assinatura no CNPJ de ${pagador.razao}: cobra todo mês e para sozinha na ${n}ª.` : `Link no nome da empresa ${pagador.razao}; ela escolhe de 1x até ${n}x, sem juros.`)
          : semCpf ? <b style={{ color: "var(--err-ink)" }}>Falta o CPF de {outroPagador ? quemPaga.nome : "quem compra"}.</b>
          : recorrente ? `Assinatura no nome de ${quemPaga.nome} (CPF ${cpf}): cobra todo mês e para sozinha na ${n}ª.`
          : `Link no nome de ${quemPaga.nome} (CPF ${cpf}); ele(a) escolhe de 1x até ${n}x, sem juros.`}
      </span>
      {erro && <p className="w-full text-[12px]" style={{ color: "var(--err-ink)" }}>{erro}</p>}
    </div>
  );
}

export default function PagamentoLinhas({ linhas, total, onLinhas, pix, links, comprovantes, pessoas = [], onMercadoPago, temExpedicao = true, linkMp }: {
  linhas: LinhaPagamento[];
  /** 22/12 (Everton): quem está na venda. Com 2+ pessoas, cada linha diz de quem é (o contrato de cada um sai só com o dele). */
  pessoas?: PessoaDoPagamento[];
  total: number;
  onLinhas: (l: LinhaPagamento[]) => void;
  /** 13/12: com isto, toda linha de Pix ganha o "Gerar Pix" (QR + copia e cola, Conta Simples). */
  pix?: ContextoPix;
  /** 15/12: com isto, linha de Crédito / Crédito recorrente mostra o link já gerado ou gera ali. */
  links?: LinksDaVenda;
  /** 16/12: com isto, a linha de Pix deixa ANEXAR COMPROVANTE (pago direto na chave) em vez de gerar o Pix. */
  comprovantes?: ComprovantesDoRef;
  /** 24/12: com isto, a linha "Link de pagamento" ganha o simulador do Mercado Pago (pacote/outros).
   *  Recebe quanto o valor da venda sobe e a taxa (custo). Devolve erro em texto, ou null quando aplicou. */
  onMercadoPago?: (acrescimo: number, s: Simulacao, taxaAnterior: number) => string | null;
  /** 24/12 (Everton): "pix de entrada só é válido para expedição". Sem expedição: some o Pix de entrada e o
   *  cartão vai pelo Mercado Pago (Pagar.me só se o Financeiro já aprovou e gerou o link). */
  temExpedicao?: boolean;
  /** 24/12: link do Mercado Pago que está no Card (o pagamento dele vem pronto na linha). */
  linkMp?: string | null;
}) {
  const lista = linhas.length ? linhas : [linhaVazia()];
  const c = conferirPagamento(lista, total);
  // 16/12 (Everton): PF ou PJ — uma escolha por venda, vale para os links que ainda vão ser gerados.
  const [pagador, setPagador] = useState<Pagador>(PAGADOR_PF);
  const [pagadorTocado, setPagadorTocado] = useState(false);
  const listaLinks = links?.lista;
  useEffect(() => { if (!pagadorTocado && listaLinks) setPagador(pagadorDosLinks(listaLinks)); }, [listaLinks, pagadorTocado]);
  const temLinhaDeLink = !!links && lista.some((l) => l.forma === "credito" || l.forma === "credito_recorrente");
  const mudar = (chave: string, p: Partial<LinhaPagamento>) => onLinhas(lista.map((l) => (l.chave === chave ? { ...l, ...p } : l)));
  const tirar = (chave: string) => onLinhas(lista.length > 1 ? lista.filter((l) => l.chave !== chave) : [linhaVazia()]);
  // 26/11: a 1ª linha já nasce com o total da venda (antes vinha vazia); o vendedor só
  // escolhe a forma e a data — ou ajusta o valor e adiciona as outras linhas.
  const unicaVazia = lista.length === 1 && !lista[0].valor.trim();
  useEffect(() => {
    if (unicaVazia && total > 0) onLinhas([{ ...lista[0], valor: String(Math.round(total * 100) / 100).replace(".", ",") }]);
  }, [unicaVazia, total]); // eslint-disable-line react-hooks/exhaustive-deps
  // Nova linha já vem com o que falta pra fechar o total (a pessoa só ajusta).
  const adicionar = () => onLinhas([...lista, { ...linhaVazia(), valor: c.diferenca > 0 ? String(c.diferenca).replace(".", ",") : "" }]);
  const porPessoa = pessoas.filter((p) => p.nome.trim()).length >= 2;
  const avisosPessoas = porPessoa ? problemasDePessoas(lista, pessoas) : [];
  const escolher = (chave: string, f: FormaNova) => mudar(chave, f === "pix_entrada" ? { forma: f, parcelas: "1" } : { forma: f });
  // 16/12: por linha de Pix, "Gerar Pix" OU "Anexar comprovante" (um ou o outro).
  const [modoPix, setModoPix] = useState<Record<string, "pix" | "comprovante">>({});
  // 24/12: linha "Link de pagamento" pelo Pagar.me (gera aqui) ou pelo Mercado Pago (simula e o vendedor cria o link lá).
  const [modoCartao, setModoCartao] = useState<Record<string, "pagarme" | "mp">>({});

  return (
    <div className="space-y-3">
      {temLinhaDeLink && <EscolhaPagador valor={pagador} cpfCliente={links!.cpf} onMudar={(p) => { setPagadorTocado(true); setPagador(p); }} />}
      {lista.map((l, n) => {
        const prob = problemaDaLinha(l, n + 1);
        const entrada = l.forma === "pix_entrada";
        return (
          <div key={l.chave} className="rounded-xl p-3" style={{ border: `1px solid ${prob ? "var(--red, #dc2626)" : "var(--line)"}` }}>
            <div className="flex items-center gap-2 mb-2">
              <span className="text-[13px] font-bold flex-1" style={{ color: "var(--ink)" }}>Pagamento {n + 1}</span>
              {(lista.length > 1 || l.valor || l.forma) && (() => {
                // Comprovante anexado fica preso ao número da linha: tira o comprovante antes, senão ele "pula" pra linha de baixo.
                const compPreso = !!comprovantes?.lista.some((c) => c.ordem === n + 1 && c.status !== "recusado");
                return <Botao variante="fantasma" disabled={compPreso} onClick={() => tirar(l.chave)}
                  title={compPreso ? "Esta linha tem comprovante anexado: exclua o comprovante antes de tirar a linha." : undefined}>Tirar</Botao>;
              })()}
            </div>
            {porPessoa && (
              <div className="mb-2">
                <p className="text-[12px] font-semibold mb-1" style={{ color: "var(--ink2)" }}>De quem é este pagamento?</p>
                <div role="radiogroup" aria-label={`De quem é o pagamento ${n + 1}`} className="flex flex-wrap gap-1.5">
                  {[...pessoas.filter((p) => p.nome.trim()).map((p) => ({ id: p.nome.trim(), rotulo: p.nome.trim() })), { id: PAGA_TODOS, rotulo: "Um paga por todos" }].map((o) => {
                    const on = (l.pessoa ?? "").trim().toLowerCase() === o.id.toLowerCase();
                    return (
                      <button key={o.id} type="button" role="radio" aria-checked={on} onClick={() => mudar(l.chave, { pessoa: o.id })}
                        className="rounded-lg px-2.5 py-1.5 text-[12.5px] font-semibold transition-colors"
                        style={{ border: `2px solid ${on ? "var(--rel)" : "var(--line)"}`, background: on ? "var(--rel-soft)" : "var(--card)", color: "var(--ink)" }}>
                        {on && <span aria-hidden>✓ </span>}{o.rotulo}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
            <div role="radiogroup" aria-label={`Forma do pagamento ${n + 1}`} className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 mb-2">
              {(Object.keys(FORMAS_LINHA) as FormaNova[]).filter((f) => f !== "pix_entrada" || temExpedicao || l.forma === "pix_entrada").map((f) => {
                const on = l.forma === f;
                return (
                  <button key={f} type="button" role="radio" aria-checked={on} onClick={() => escolher(l.chave, f)}
                    className="rounded-lg px-2.5 py-2 text-[13px] font-semibold text-left transition-colors"
                    style={{ border: `2px solid ${on ? "var(--rel)" : "var(--line)"}`, background: on ? "var(--rel-soft)" : "var(--card)", color: "var(--ink)" }}>
                    {on && <span aria-hidden>✓ </span>}{FORMAS_LINHA[f]}
                  </button>
                );
              })}
            </div>
            {l.forma && formaLegada(l.forma) && (
              <p className="text-[12px] mb-2" style={{ color: "var(--err-ink)" }}>Estava como "{ROTULO_FORMA[l.forma]}" — escolha uma das formas acima.</p>
            )}
            {l.forma && !formaLegada(l.forma) && (
              <p className="text-[12px] mb-2" style={{ color: "var(--ink3)" }}>{AJUDA_FORMA[l.forma]}</p>
            )}
            <div className={`grid gap-2 ${entrada ? "grid-cols-2" : "grid-cols-2 sm:grid-cols-3"}`}>
              <Campo rotulo="Valor (R$)">
                <Entrada inputMode="decimal" placeholder="0,00" value={l.valor} onChange={(e) => mudar(l.chave, { valor: e.target.value })} />
              </Campo>
              <Campo rotulo={entrada ? "Data da entrada" : Number(l.parcelas) > 1 ? "1ª parcela em" : "Data"}>
                <Entrada type="date" value={l.data} onChange={(e) => mudar(l.chave, { data: e.target.value })} />
              </Campo>
              {!entrada && (
                <Campo rotulo="Parcelas">
                  <Entrada type="number" min={1} max={48} value={l.parcelas} onChange={(e) => mudar(l.chave, { parcelas: e.target.value })} />
                </Campo>
              )}
              <div className={entrada ? "col-span-2" : "col-span-2 sm:col-span-3"}>
                <Entrada value={l.obs} placeholder="Detalhe pro Financeiro (opcional): ex.: cartão da mãe, sinal já caiu" aria-label={`Detalhe do pagamento ${n + 1}`}
                  onChange={(e) => mudar(l.chave, { obs: e.target.value })} />
              </div>
            </div>
            {pix && (l.forma === "pix" || l.forma === "pix_entrada") && (() => {
              const ordem = n + 1;
              const temComp = !!comprovantes?.lista.some((c) => c.ordem === ordem && c.status !== "recusado");
              const modo = modoPix[l.chave] ?? (temComp ? "comprovante" : "pix");
              const podeComprovante = !!comprovantes && !!pix.ref;
              return (
                <div className="mt-2 space-y-2">
                  {podeComprovante && (
                    <div role="radiogroup" aria-label={`Como foi o pagamento ${ordem}`} className="flex flex-wrap gap-1.5">
                      {([["pix", "Gerar Pix"], ["comprovante", "Já pagou — anexar comprovante"]] as const).map(([m, rotulo]) => {
                        const on = modo === m;
                        return (
                          <button key={m} type="button" role="radio" aria-checked={on} onClick={() => setModoPix((s) => ({ ...s, [l.chave]: m }))}
                            className="rounded-lg px-2.5 py-1.5 text-[12.5px] font-semibold transition-colors"
                            style={{ border: `2px solid ${on ? "var(--rel)" : "var(--line)"}`, background: on ? "var(--rel-soft)" : "var(--card)", color: "var(--ink)" }}>
                            {on && <span aria-hidden>✓ </span>}{rotulo}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {podeComprovante && modo === "comprovante" ? (
                    <AnexarComprovante valor={lerValor(l.valor) ?? 0} ordem={ordem} contexto={{ ref: pix.ref, cliente: pix.cliente }} comps={comprovantes!} />
                  ) : (
                    <GerarPixVenda valor={lerValor(l.valor) ?? 0} contexto={pix} descricao={`Pagamento ${ordem}`}
                      onRecebido={(dia) => { if (!l.data) mudar(l.chave, { data: dia }); }} />
                  )}
                </div>
              );
            })()}
            {/* 23/12 (Milena): transferência/TED (ex.: empresa pagando) também anexa o comprovante. */}
            {pix && comprovantes && pix.ref && l.forma === "transferencia" && (
              <div className="mt-2">
                <AnexarComprovante valor={lerValor(l.valor) ?? 0} ordem={n + 1} contexto={{ ref: pix.ref, cliente: pix.cliente }} comps={comprovantes} />
              </div>
            )}
            {(() => {
              const cartao = l.forma === "credito";
              // Fora da expedição o Pagar.me só aparece se já existe link dele (o Financeiro aprovou e gerou).
              const temPagarme = !!links?.lista.some((x) => x.gateway === "pagarme" && x.status !== "cancelado");
              const escolhe = temExpedicao || temPagarme;
              const mp = cartao && !!onMercadoPago && (escolhe ? (modoCartao[l.chave] ?? (ehLinhaMp(l.obs) || !temExpedicao ? "mp" : "pagarme")) === "mp" : true);
              return (
                <>
                  {cartao && onMercadoPago && escolhe && (
                    <div role="radiogroup" aria-label={`Onde sai o link do pagamento ${n + 1}`} className="flex flex-wrap gap-1.5 mt-2">
                      {([["pagarme", "Pagar.me (gerar aqui)"], ["mp", "Mercado Pago (pacote/outros)"]] as const).map(([m, rotulo]) => {
                        const on = (mp ? "mp" : "pagarme") === m;
                        return (
                          <button key={m} type="button" role="radio" aria-checked={on} onClick={() => setModoCartao((s) => ({ ...s, [l.chave]: m }))}
                            className="rounded-lg px-2.5 py-1.5 text-[12.5px] font-semibold transition-colors"
                            style={{ border: `2px solid ${on ? "var(--rel)" : "var(--line)"}`, background: on ? "var(--rel-soft)" : "var(--card)", color: "var(--ink)" }}>
                            {on && <span aria-hidden>✓ </span>}{rotulo}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {mp && onMercadoPago && (
                    <div className="mt-2"><PagamentoDoLinkMp link={linkMp} lancado={/pagamento nº \d+/.test(l.obs ?? "")} onLancar={(s, d) => {
                      const antes = taxaMpDaLinha(l.obs);
                      const erro = onMercadoPago(Math.round((s.taxa - antes) * 100) / 100, s, antes);
                      if (erro) return erro;
                      const resto = semTextoMp(l.obs);
                      const txt = `${textoDaLinha(s)} · pagamento nº ${d.id}`;
                      mudar(l.chave, { valor: mostrarValor(s.cobrar), parcelas: String(s.parcelas), data: d.data, obs: resto ? `${resto} · ${txt}` : txt });
                      return null;
                    }} /></div>
                  )}
                  {!mp && links && (l.forma === "credito" || l.forma === "credito_recorrente") && (
                    <LinkDaLinha linha={l} links={links} pagador={pagador} pessoas={pessoas} onMarcar={(obs) => mudar(l.chave, { obs })} />
                  )}
                </>
              );
            })()}
            {prob && <p className="text-[12px] mt-1.5" style={{ color: "var(--err-ink)" }}>{prob}</p>}
          </div>
        );
      })}
      <button type="button" onClick={adicionar}
        className="w-full rounded-xl py-3 text-[14px] font-bold transition-colors"
        style={{ border: "2px dashed var(--rel)", background: "var(--rel-soft)", color: "var(--rel-ink)" }}>
        + Outra forma de pagamento{c.diferenca > 0 && c.soma > 0 ? ` (faltam ${brl(c.diferenca)})` : ""}
      </button>
      {porPessoa && (
        <div className="rounded-lg px-3 py-2 text-[12.5px]" style={{ background: "var(--card2)", color: "var(--ink2)" }}>
          <b>Pagamento por pessoa:</b> lance a forma de pagamento de <b>cada pessoa</b> (ex.: entrada e parcelas de uma, depois as da outra).
          No contrato, cada um sai só com o seu pagamento. Se uma pessoa paga por todos, marque "Um paga por todos".
          {avisosPessoas.length > 0 && <ul className="mt-1 space-y-0.5" style={{ color: "var(--err-ink)" }}>{avisosPessoas.map((a) => <li key={a}>{a}</li>)}</ul>}
        </div>
      )}
      <div className="rounded-lg px-3 py-2 text-[13.5px] font-semibold" role="status"
        style={{ background: c.bate ? "var(--rel-soft)" : "var(--card2)", color: c.bate ? "var(--rel-ink)" : c.soma > 0 ? "var(--err-ink)" : "var(--ink2)" }}>
        {c.bate
          ? <>Soma {brl(c.soma)} = Total {brl(c.total)} ✓</>
          : c.total <= 0
            ? <>Coloque o valor dos itens acima: o total ainda está zerado.</>
            : <>Soma {brl(c.soma)} ≠ Total {brl(c.total)} — {c.diferenca > 0 ? `faltam ${brl(c.diferenca)}` : `passou ${brl(-c.diferenca)}`}</>}
      </div>
    </div>
  );
}
