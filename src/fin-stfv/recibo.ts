// src/fin-stfv/recibo.ts — "Emitir recibo" de uma baixa (abre pronto para imprimir/salvar PDF).
import { fin, ok, type Baixa, type ParcelaV } from "./db";
import { brl, dataBR } from "./fmt";

const ESC = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));

/** Valor por extenso (reais e centavos). */
export function extenso(v: number): string {
  const u = ["", "um", "dois", "três", "quatro", "cinco", "seis", "sete", "oito", "nove", "dez", "onze", "doze", "treze", "quatorze", "quinze", "dezesseis", "dezessete", "dezoito", "dezenove"];
  const d = ["", "", "vinte", "trinta", "quarenta", "cinquenta", "sessenta", "setenta", "oitenta", "noventa"];
  const c = ["", "cento", "duzentos", "trezentos", "quatrocentos", "quinhentos", "seiscentos", "setecentos", "oitocentos", "novecentos"];
  const ate999 = (n: number): string => {
    if (n === 100) return "cem";
    const p: string[] = [];
    if (n >= 100) { p.push(c[Math.floor(n / 100)]); n %= 100; }
    if (n >= 20) { p.push(d[Math.floor(n / 10)]); n %= 10; }
    if (n > 0) p.push(u[n]);
    return p.join(" e ");
  };
  const tot = Math.round(Math.abs(v) * 100); // 12/12: em centavos inteiros (4,10 − 0,10 dava "três reais e cem centavos")
  const inteiro = Math.floor(tot / 100);
  const cent = tot % 100;
  const partes: string[] = [];
  const mi = Math.floor(inteiro / 1e6), mil = Math.floor((inteiro % 1e6) / 1000), resto = inteiro % 1000;
  if (mi) partes.push(`${ate999(mi)} ${mi === 1 ? "milhão" : "milhões"}`);
  if (mil) partes.push(mil === 1 ? "mil" : `${ate999(mil)} mil`);
  if (resto) partes.push(ate999(resto));
  let txt = partes.length > 1 ? `${partes.slice(0, -1).join(" ")}${resto && (resto < 100 || resto % 100 === 0) ? " e " : " "}${partes.at(-1)}` : partes.join("");
  if (inteiro) txt += `${mi && !mil && !resto ? " de" : ""} ${inteiro === 1 ? "real" : "reais"}`;
  if (cent) txt += `${inteiro ? " e " : ""}${ate999(cent)} ${cent === 1 ? "centavo" : "centavos"}`;
  return txt.trim() || "zero reais";
}

export async function emitirRecibo(parcela: ParcelaV, baixa?: Baixa) {
  const b = baixa ?? (ok(await fin.from("stfv_baixas").select("*").eq("parcela_id", parcela.id).order("data", { ascending: false }).limit(1)) as Baixa[])[0];
  if (!b) throw new Error("Esse lançamento ainda não tem pagamento/recebimento.");
  const pessoa = parcela.pessoa_id ? (ok(await fin.from("stfv_pessoas").select("nome, documento").eq("id", parcela.pessoa_id).single()) as { nome: string; documento: string | null }) : null;
  const total = Number(b.valor) + Number(b.juros) + Number(b.multa) - Number(b.desconto);
  const receb = parcela.tipo === "receber";
  const empresa = "Se Tu For Eu Vou Viagens";
  const quemPaga = receb ? (pessoa?.nome ?? "—") : empresa;
  const quemRecebe = receb ? empresa : (pessoa?.nome ?? "—");
  const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Recibo</title>
<style>body{font-family:system-ui,sans-serif;max-width:720px;margin:40px auto;color:#111;padding:0 20px}h1{font-size:22px;display:flex;justify-content:space-between}
.box{border:1px solid #ccc;border-radius:10px;padding:20px;line-height:1.7;font-size:15px}.ass{margin-top:60px;text-align:center}.ass div{border-top:1px solid #111;width:320px;margin:0 auto;padding-top:6px}
@media print{button{display:none}}</style></head><body>
<h1><span>RECIBO</span><span>R$ ${brl(total)}</span></h1>
<div class="box">Recebi(emos) de <b>${ESC(quemPaga)}</b>${!receb ? "" : pessoa?.documento ? ` (${ESC(pessoa.documento)})` : ""} a importância de <b>R$ ${brl(total)}</b> (${ESC(extenso(total))}),
referente a <b>${ESC(parcela.descricao)}</b>${parcela.parcelas_total > 1 ? ` — parcela ${parcela.numero}/${parcela.parcelas_total}` : ""}.<br>
Pagamento em ${dataBR(b.data)}${b.forma_pagamento ? `, via ${ESC(b.forma_pagamento)}` : ""}.
${Number(b.juros) || Number(b.multa) || Number(b.desconto) ? `<br>Valor da parcela R$ ${brl(Number(b.valor))}${Number(b.juros) ? ` · juros R$ ${brl(Number(b.juros))}` : ""}${Number(b.multa) ? ` · multa R$ ${brl(Number(b.multa))}` : ""}${Number(b.desconto) ? ` · desconto R$ ${brl(Number(b.desconto))}` : ""}` : ""}</div>
<p style="margin-top:24px">${new Date().toLocaleDateString("pt-BR", { day: "2-digit", month: "long", year: "numeric" })}</p>
<div class="ass"><div>${ESC(quemRecebe)}</div></div>
<p style="text-align:center;margin-top:30px"><button onclick="print()">Imprimir / salvar PDF</button></p></body></html>`;
  const w = window.open("", "_blank");
  if (!w) throw new Error("O navegador bloqueou a janela do recibo. Libere pop-ups para o QS.");
  w.document.write(html);
  w.document.close();
}
