// PDF da viagem (gerado no navegador, sob demanda — import() dinâmico no clique).
// Porte de app/amigo/ViagemPDF.tsx do app antigo (@react-pdf) para o pdfmake 0.2 que
// o QS já usa. Mesma estrutura: capa com foto → resumo → extensão → roteiro resumido →
// dia a dia (banner com foto) → voos → passeios → hospedagem → info → avisos → links →
// ingressos/vouchers/cartão/seguro → encerramento.
// Diferenças: fonte Roboto (a do pdfmake) no lugar da Inter, sem emojis (a fonte não
// tem os glifos) e o banner de cada dia é montado num canvas (foto + texto).
import type { AmigoExpedicao } from "../api";
import { formatDate } from "@/expedicoes/lib/utils";
import { heroDoDestino, fechoDoDestino, diaImgFallback } from "./fotos";

const DARK = "#09282B";
const TEAL_600 = "#104146";
const TEAL_400 = "#325A5E";
const LIME = "#D7F264";
const LIME_DEEP = "#C0E046";
const GREEN_SOFT = "#CBD8CE";
const OFF = "#F8F6F7";
const INK = "#123338";
const MUTED = "#325A5E";
const CRITICO = "#C0392B";

const A4 = { w: 595.28, h: 841.89 };
const MARGEM = { x: 38, top: 52, bottom: 40 };
const LARG = A4.w - MARGEM.x * 2;

type No = Record<string, unknown> | string;

function noites(embarque: string, retorno: string): number {
  const a = new Date(embarque.slice(0, 10));
  const b = new Date(retorno.slice(0, 10));
  const d = Math.round((b.getTime() - a.getTime()) / 86400000);
  return Number.isFinite(d) && d > 0 ? d : 0;
}
function corAviso(tipo: string): string {
  const t = (tipo || "").toLowerCase();
  if (t.includes("alert") || t.includes("aten") || t.includes("import")) return CRITICO;
  if (t.includes("dica") || t.includes("tip")) return LIME_DEEP;
  return TEAL_400;
}

// ── imagens ────────────────────────────────────────────────────────────────
async function carregarImagem(url: string): Promise<HTMLImageElement | ImageBitmap | null> {
  try {
    if (/\.svg(\?|$)/i.test(url)) {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.src = url;
      await img.decode();
      return img;
    }
    const res = await fetch(url);
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!/^image\//i.test(blob.type)) return null;
    return await createImageBitmap(blob);
  } catch {
    return null;
  }
}
const dims = (i: HTMLImageElement | ImageBitmap) =>
  "naturalWidth" in i ? { w: i.naturalWidth || 600, h: i.naturalHeight || 200 } : { w: i.width, h: i.height };

/** Recorta a foto no formato pedido (centro, como object-fit: cover) e devolve JPEG. */
function recorte(img: HTMLImageElement | ImageBitmap, w: number, h: number, escuro = 0): string | null {
  const c = document.createElement("canvas");
  c.width = Math.round(w);
  c.height = Math.round(h);
  const ctx = c.getContext("2d");
  if (!ctx) return null;
  const d = dims(img);
  const esc = Math.max(c.width / d.w, c.height / d.h);
  const dw = d.w * esc, dh = d.h * esc;
  ctx.drawImage(img, (c.width - dw) / 2, (c.height - dh) / 2, dw, dh);
  if (escuro) {
    ctx.fillStyle = `rgba(9,40,43,${escuro})`;
    ctx.fillRect(0, 0, c.width, c.height);
    const g = ctx.createLinearGradient(0, c.height * 0.42, 0, c.height);
    g.addColorStop(0, "rgba(9,40,43,0)");
    g.addColorStop(1, "rgba(9,40,43,0.6)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, c.width, c.height);
  }
  return c.toDataURL("image/jpeg", 0.82);
}

/** Logo (SVG) rasterizado em PNG, na largura pedida (×3 pra ficar nítido). */
function rasterizar(img: HTMLImageElement | ImageBitmap, largura: number): { data: string; h: number } | null {
  const d = dims(img);
  const w = Math.round(largura * 3), h = Math.round((largura * 3 * d.h) / d.w);
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, w, h);
  return { data: c.toDataURL("image/png"), h: (largura * d.h) / d.w };
}

/** Banner do dia: foto (ou teal) + sombra + selo "DIA n" + data/cidade + título. */
function bannerDia(img: HTMLImageElement | ImageBitmap | null, dia: number, meta: string, titulo: string): string | null {
  const S = 3, W = LARG * S, H = 132 * S;
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const ctx = c.getContext("2d");
  if (!ctx) return null;
  if (img) {
    const d = dims(img);
    const esc = Math.max(W / d.w, H / d.h);
    ctx.drawImage(img, (W - d.w * esc) / 2, (H - d.h * esc) / 2, d.w * esc, d.h * esc);
  } else {
    ctx.fillStyle = DARK;
    ctx.fillRect(0, 0, W, H);
  }
  ctx.fillStyle = "rgba(9,40,43,0.25)";
  ctx.fillRect(0, 0, W, H);
  const g = ctx.createLinearGradient(0, H * 0.28, 0, H);
  g.addColorStop(0, "rgba(9,40,43,0)");
  g.addColorStop(1, "rgba(9,40,43,0.78)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  const fonte = (peso: number, px: number) => `${peso} ${px * S}px Inter, "Segoe UI", Roboto, Arial, sans-serif`;
  // título (até 2 linhas), de baixo pra cima
  ctx.font = fonte(700, 15);
  const linhas: string[] = [];
  let atual = "";
  for (const p of (titulo || "").split(/\s+/)) {
    const t = atual ? `${atual} ${p}` : p;
    if (ctx.measureText(t).width > W - 22 * S && atual) { linhas.push(atual); atual = p; } else atual = t;
  }
  if (atual) linhas.push(atual);
  const tit = linhas.slice(0, 2);
  let y = H - 11 * S;
  ctx.fillStyle = OFF;
  for (let i = tit.length - 1; i >= 0; i--) { ctx.fillText(tit[i], 11 * S, y); y -= 17 * S; }
  // selo + meta
  const yChip = y - 4 * S;
  ctx.font = fonte(700, 8);
  const txt = `DIA ${dia}`;
  const cw = ctx.measureText(txt).width + 12 * S;
  ctx.fillStyle = LIME;
  ctx.fillRect(11 * S, yChip - 10 * S, cw, 14 * S);
  ctx.fillStyle = DARK;
  ctx.fillText(txt, 17 * S, yChip);
  if (meta) {
    ctx.font = fonte(400, 8);
    ctx.fillStyle = OFF;
    ctx.fillText(meta, 11 * S + cw + 7 * S, yChip);
  }
  return c.toDataURL("image/jpeg", 0.85);
}

// ── blocos ─────────────────────────────────────────────────────────────────
const secaoTitulo = (t: string, hint?: string): No => ({
  stack: [
    { canvas: [{ type: "rect", x: 0, y: 0, w: 30, h: 3, r: 1.5, color: LIME }], margin: [0, 0, 0, 7] },
    { text: t, style: "secaoTitulo" },
    ...(hint ? [{ text: hint, style: "secaoHint" }] : []),
  ],
  margin: [0, 20, 0, 10],
});
/** Cartão branco com borda (tabela de 1 célula). */
const cartao = (conteudo: No[], acento?: string): No => ({
  table: { widths: ["*"], body: [[{ stack: conteudo, margin: [4, 4, 4, 4] }]] },
  layout: {
    hLineColor: () => GREEN_SOFT, vLineColor: (i: number) => (i === 0 && acento ? acento : GREEN_SOFT),
    vLineWidth: (i: number) => (i === 0 && acento ? 4 : 1), hLineWidth: () => 1,
    fillColor: () => "#ffffff",
  },
  margin: [0, 0, 0, 7],
  unbreakable: true,
});
const chip = (t: string, link?: string | null): No => ({
  table: { body: [[{ text: t, style: "chip", ...(link ? { link } : {}) }]] },
  layout: { hLineWidth: () => 0, vLineWidth: () => 0, fillColor: () => LIME, paddingLeft: () => 6, paddingRight: () => 6, paddingTop: () => 2, paddingBottom: () => 2 },
  margin: [0, 5, 0, 0],
});
const meta = (t: string): No => ({ text: t, style: "meta" });
const texto = (t: string): No => ({ text: t, style: "texto" });

/** Gera o PDF da viagem e devolve o Blob. */
export async function gerarPdfViagem(exp: AmigoExpedicao, nome: string): Promise<Blob> {
  const [{ default: pdfMake }, { default: fontes }] = await Promise.all([
    import("pdfmake/build/pdfmake"),
    import("pdfmake/build/vfs_fonts"),
  ]);
  const vfs = fontes?.pdfMake?.vfs ?? fontes?.vfs ?? fontes;
  if (pdfMake.addVirtualFileSystem) pdfMake.addVirtualFileSystem(vfs);
  else pdfMake.vfs = vfs;

  // Baixa tudo em paralelo (fotos que falharem são puladas, como no antigo).
  const urls = new Set<string>();
  const cover = heroDoDestino(exp.destino);
  const fecho = fechoDoDestino(exp.destino);
  if (cover) urls.add(cover);
  if (fecho) urls.add(fecho);
  exp.roteiro.forEach((d) => {
    d.fotos.forEach((f) => urls.add(f.url));
    (d.passeios_opcionais ?? []).forEach((p) => { if (p.comprou && p.foto_url) urls.add(p.foto_url); });
    const fb = diaImgFallback(exp.destino, d.dia);
    if (fb) urls.add(fb);
  });
  const logos = {
    off: "/portal/brand/logo-horizontal-off-white.svg",
    teal: "/portal/brand/logo-horizontal-dark-teal.svg",
    circ: "/portal/brand/logo-circular-off-white.svg",
  };
  Object.values(logos).forEach((u) => urls.add(u));
  const imgs = new Map<string, HTMLImageElement | ImageBitmap>();
  await Promise.all([...urls].map(async (u) => { const i = await carregarImagem(u); if (i) imgs.set(u, i); }));
  const pega = (u: string | null | undefined) => (u ? imgs.get(u) ?? null : null);

  const logoOff = pega(logos.off) ? rasterizar(pega(logos.off)!, 232) : null;
  const logoTeal = pega(logos.teal) ? rasterizar(pega(logos.teal)!, 74) : null;
  const logoCirc = pega(logos.circ) ? rasterizar(pega(logos.circ)!, 122) : null;
  const nts = noites(exp.data_embarque, exp.data_retorno);
  const meuHotel = exp.quartos[0];
  const conteudo: No[] = [];

  // ===== CAPA =====
  const fundo = (img: HTMLImageElement | ImageBitmap | null): No[] => [
    { canvas: [{ type: "rect", x: 0, y: 0, w: A4.w, h: A4.h, color: DARK }], absolutePosition: { x: 0, y: 0 } },
    ...(img ? [{ image: recorte(img, A4.w * 2, A4.h * 2, 0.5), width: A4.w, height: A4.h, absolutePosition: { x: 0, y: 0 } }] : []),
  ];
  conteudo.push(...fundo(pega(cover)));
  if (logoOff) conteudo.push({ image: logoOff.data, width: 232, absolutePosition: { x: 48, y: 70 } });
  const metaCapa = (rot: string, val: string): No => ({ stack: [{ text: rot, style: "capaRot" }, { text: val, fontSize: 11, color: OFF }], width: "auto", margin: [0, 0, 26, 0] });
  conteudo.push({
    absolutePosition: { x: 48, y: 470 },
    stack: [
      { canvas: [{ type: "rect", x: 0, y: 0, w: 54, h: 3, color: LIME }], margin: [0, 0, 0, 16] },
      { text: exp.tipo === "pacote" ? "SUA VIAGEM" : "SUA EXPEDIÇÃO", bold: true, fontSize: 9, color: LIME, characterSpacing: 3, margin: [0, 0, 0, 8] },
      { text: exp.nome, bold: true, fontSize: 32, color: OFF, lineHeight: 1.05, width: A4.w - 96 },
      { text: exp.destino, italics: true, fontSize: 15, color: GREEN_SOFT, margin: [0, 12, 0, 0] },
      {
        columns: [
          metaCapa("EMBARQUE", formatDate(exp.data_embarque)),
          metaCapa("RETORNO", formatDate(exp.data_retorno)),
          ...(nts > 0 ? [metaCapa("DURAÇÃO", `${nts} ${nts === 1 ? "noite" : "noites"}`)] : []),
        ],
        margin: [0, 14, 0, 0],
      },
      { canvas: [{ type: "line", x1: 0, y1: 0, x2: A4.w - 96, y2: 0, lineWidth: 1, lineColor: TEAL_600 }], margin: [0, 24, 0, 14] },
      { text: "PREPARADO PARA", style: "capaRot", fontSize: 8 },
      { text: nome, fontSize: 17, color: LIME, margin: [0, 3, 0, 0] },
      { text: "Explorando o extraordinário.\nPlanejando o inesquecível.", italics: true, fontSize: 12, color: GREEN_SOFT, margin: [0, 24, 0, 0] },
    ],
  });
  conteudo.push({ text: "", pageBreak: "after" });

  // ===== RESUMO =====
  const fato = (rot: string, val: string, sub?: string | null): No => ({
    stack: [{ text: rot, style: "fatoRot" }, { text: val, fontSize: 12.5, color: OFF }, ...(sub ? [{ text: sub, fontSize: 8, color: GREEN_SOFT, margin: [0, 1, 0, 0] }] : [])],
    margin: [0, 0, 12, 13],
  });
  const fatos: No[] = [
    fato("DESTINO", exp.destino),
    fato("QUANDO", `${formatDate(exp.data_embarque)} a ${formatDate(exp.data_retorno)}`, nts > 0 ? `${nts} ${nts === 1 ? "noite" : "noites"}` : null),
  ];
  if (exp.voo.companhia || exp.voo.localizador) fatos.push(fato("SEU VOO", exp.voo.companhia ?? "A definir", exp.voo.localizador ? `Localizador ${exp.voo.localizador}` : null));
  if (meuHotel) fatos.push(fato("SUA HOSPEDAGEM", meuHotel.hotel_cidade ?? "Hospedagem", meuHotel.tipo));
  const linhasFatos: No[][] = [];
  for (let i = 0; i < fatos.length; i += 2) linhasFatos.push([fatos[i], fatos[i + 1] ?? ""]);
  conteudo.push(secaoTitulo("Sua viagem em resumo"), {
    table: { widths: ["50%", "50%"], body: linhasFatos },
    layout: { hLineWidth: () => 0, vLineWidth: () => 0, fillColor: () => DARK, paddingLeft: (i: number) => (i === 0 ? 16 : 4), paddingTop: (i: number) => (i === 0 ? 16 : 0), paddingBottom: (i: number, n: { table: { body: unknown[] } }) => (i === n.table.body.length - 1 ? 4 : 0) },
  });

  const linhaResumo = (cols: No[]): No => ({
    table: { widths: ["*"], body: [[{ columns: cols, columnGap: 8 }]] },
    layout: { hLineWidth: (i: number) => (i === 1 ? 1 : 0), vLineWidth: () => 0, hLineColor: () => GREEN_SOFT, paddingLeft: () => 0, paddingRight: () => 0, paddingTop: () => 5, paddingBottom: () => 5 },
    unbreakable: true,
  });

  // ---- Extensão ----
  if (exp.extensoes_contratadas.length > 0) {
    conteudo.push(secaoTitulo(exp.extensoes_contratadas.length === 1 ? "Sua extensão" : "Suas extensões", "Os dias e voos da sua extensão já estão incluídos neste roteiro."));
    exp.extensoes_contratadas.forEach((x) => conteudo.push(linhaResumo([
      { text: x.nome, bold: true, fontSize: 10, color: INK, width: "*" },
      ...(x.descricao ? [{ text: x.descricao, style: "meta", width: "auto" }] : []),
    ])));
  }

  // ---- Roteiro resumido ----
  if (exp.roteiro.length > 0) {
    conteudo.push(secaoTitulo("Roteiro resumido", "Uma visão geral dia a dia. O detalhe completo vem logo abaixo."));
    exp.roteiro.forEach((d) => {
      const principal = (d.passeios_opcionais ?? []).find((p) => p.comprou && p.tipo !== "adicional") ?? null;
      const titulo = principal ? principal.titulo || "Passeio contratado" : d.titulo;
      conteudo.push(linhaResumo([
        { text: `Dia ${d.dia}`, bold: true, fontSize: 8, color: DARK, background: LIME, width: 40, alignment: "center" },
        { text: titulo || "—", bold: true, fontSize: 10, color: INK, width: "*" },
        { text: [d.data ? formatDate(d.data) : null, d.cidade].filter(Boolean).join(" · "), style: "meta", width: "auto" },
      ]));
    });

    // ---- Dia a dia ----
    conteudo.push({ ...(secaoTitulo("Roteiro dia a dia (previsto)") as object), pageBreak: "before" });
    exp.roteiro.forEach((d) => {
      const contratados = (d.passeios_opcionais ?? []).filter((p) => p.comprou);
      const principal = contratados.find((p) => p.tipo !== "adicional") ?? null;
      const extras = contratados.filter((p) => p !== principal);
      const titulo = principal ? principal.titulo || "Passeio contratado" : d.titulo;
      const descricao = principal ? principal.descricao : d.descricao;
      const imgDb = principal ? pega(principal.foto_url) : d.fotos.map((f) => pega(f.url)).find(Boolean) ?? null;
      const img = imgDb ?? pega(diaImgFallback(exp.destino, d.dia));
      const banner = bannerDia(img, d.dia, [d.data ? formatDate(d.data) : null, d.cidade].filter(Boolean).join("   ·   "), titulo || "");
      const corpo: No[] = [];
      if (principal) corpo.push(chip("Você adquiriu"));
      if (descricao) corpo.push(texto(descricao));
      if (!principal && (d.refeicoes || d.hospedagem)) {
        corpo.push({ text: [d.refeicoes ? `Refeições: ${d.refeicoes}` : null, d.hospedagem ? `Hospedagem: ${d.hospedagem}` : null].filter(Boolean).join("     "), fontSize: 8, color: DARK, margin: [0, 7, 0, 0] });
      }
      extras.forEach((p) => {
        corpo.push(chip(`Você adquiriu: ${p.titulo || "Passeio adicional"}`));
        if (p.descricao) corpo.push(texto(p.descricao));
      });
      conteudo.push({
        table: { widths: ["*"], body: [[banner ? { image: banner, width: LARG - 2, margin: [0, 0, 0, 0] } : ""], ...(corpo.length ? [[{ stack: corpo, margin: [10, 8, 10, 10] }]] : [])] },
        layout: { hLineColor: () => GREEN_SOFT, vLineColor: () => GREEN_SOFT, hLineWidth: (i: number) => (i === 1 ? 0 : 1), vLineWidth: () => 1, paddingLeft: () => 0, paddingRight: () => 0, paddingTop: () => 0, paddingBottom: () => 0, fillColor: () => "#ffffff" },
        margin: [0, 0, 0, 9],
        unbreakable: true,
      });
    });
  }

  // ---- Voos ----
  conteudo.push({ ...(secaoTitulo("Deslocamentos e voos") as object), pageBreak: "before" });
  if (exp.voos_grupo.length > 0) {
    exp.voos_grupo.forEach((v) => {
      const pe: No[] = [];
      if (v.localizador) pe.push(meta(`Localizador: ${v.localizador}`));
      if (v.observacoes) pe.push(texto(v.observacoes));
      if (v.voucher_url) pe.push(chip("Voucher disponível no portal"));
      conteudo.push({
        table: {
          widths: ["*"],
          body: [
            [{ columns: [{ text: v.trecho, bold: true, fontSize: 9, color: OFF }, { text: [v.companhia, v.numero_voo].filter(Boolean).join(" ") || "Voo", bold: true, fontSize: 8, color: LIME, alignment: "right" }], fillColor: DARK, margin: [10, 5, 10, 5] }],
            [{
              columns: [
                { stack: [{ text: v.origem ?? "—", bold: true, fontSize: 18, color: DARK }, ...(v.partida ? [{ text: `Partida ${v.partida}`, style: "meta" }] : [])] },
                { text: "------>", fontSize: 12, color: LIME_DEEP, width: "auto", margin: [12, 6, 12, 0] },
                { stack: [{ text: v.destino ?? "—", bold: true, fontSize: 18, color: DARK, alignment: "right" }, ...(v.chegada ? [{ text: `Chegada ${v.chegada}`, style: "meta", alignment: "right" }] : [])] },
              ],
              margin: [12, 10, 12, pe.length ? 2 : 10],
            }],
            ...(pe.length ? [[{ stack: pe, margin: [12, 0, 12, 9] }]] : []),
          ],
        },
        layout: { hLineColor: () => GREEN_SOFT, vLineColor: () => GREEN_SOFT, hLineWidth: (i: number, n: { table: { body: unknown[] } }) => (i === 0 || i === n.table.body.length ? 1 : 0), vLineWidth: () => 1, paddingLeft: () => 0, paddingRight: () => 0, paddingTop: () => 0, paddingBottom: () => 0 },
        margin: [0, 0, 0, 7],
        unbreakable: true,
      });
    });
  } else {
    conteudo.push({ text: "Detalhes dos voos serão informados em breve.", style: "vazio" });
  }
  if (exp.voo.companhia || exp.voo.localizador) {
    conteudo.push(meta(`Seu voo: ${exp.voo.companhia ?? "—"}${exp.voo.localizador ? ` · localizador ${exp.voo.localizador}` : ""}`));
  }

  // ---- Passeios ----
  if (exp.passeios.length > 0) {
    conteudo.push(secaoTitulo("Passeios e ingressos"));
    exp.passeios.forEach((p) => conteudo.push(cartao([
      { text: p.nome, style: "itemTitulo" },
      meta([p.data ? formatDate(p.data) : null, p.horario, p.local].filter(Boolean).join(" · ")),
      ...(p.observacoes ? [texto(p.observacoes)] : []),
      ...(p.voucher_url ? [chip("Voucher disponível no portal")] : []),
    ])));
  }

  // ---- Hospedagem ----
  if (exp.quartos.length > 0) {
    conteudo.push(secaoTitulo("Sua hospedagem"));
    exp.quartos.forEach((q) => conteudo.push(cartao([
      { text: q.hotel_cidade ?? "Hospedagem", style: "itemTitulo" },
      meta(`${q.tipo}${q.check_in || q.check_out ? ` · ${q.check_in ? formatDate(q.check_in) : "—"} a ${q.check_out ? formatDate(q.check_out) : "—"}` : ""}`),
    ])));
  }

  // ---- Informações do destino ----
  if (exp.info.length > 0) {
    conteudo.push({ ...(secaoTitulo("Informações do destino") as object), pageBreak: "before" });
    exp.info.forEach((b, i) => conteudo.push(cartao([{
      columns: [
        { text: String(i + 1).padStart(2, "0"), bold: true, fontSize: 16, color: LIME_DEEP, width: 26 },
        { stack: [{ text: b.titulo, style: "itemTitulo" }, texto(b.conteudo), ...b.pdfs.map((pdf) => chip(pdf.label, pdf.url))], width: "*" },
      ],
    }])));
  }

  // ---- Avisos ----
  if (exp.avisos.length > 0) {
    conteudo.push(secaoTitulo("Avisos e boas práticas"));
    exp.avisos.forEach((a) => conteudo.push(cartao([
      { text: a.tipo.toUpperCase(), bold: true, fontSize: 7, characterSpacing: 1, color: corAviso(a.tipo), margin: [0, 0, 0, 2] },
      { text: a.titulo, style: "itemTitulo" },
      texto(a.conteudo),
    ], corAviso(a.tipo))));
  }

  // ---- Links ----
  if (exp.links.length > 0) {
    conteudo.push(secaoTitulo("Links úteis"));
    exp.links.forEach((l) => conteudo.push(linhaResumo([
      { text: l.label, bold: true, fontSize: 9, color: DARK, width: 150 },
      { text: l.url, fontSize: 8, color: TEAL_400, link: l.url, width: "*" },
    ])));
  }

  // ---- Arquivos do próprio viajante ----
  const arquivos = (titulo: string, hint: string, itens: { nome: string; url: string }[], acao: string) => {
    if (itens.length === 0) return;
    conteudo.push(secaoTitulo(titulo, hint));
    itens.forEach((g) => conteudo.push(cartao([
      { text: g.nome, style: "itemTitulo" },
      g.url ? chip(acao, g.url) : chip("Disponível no portal"),
    ])));
  };
  arquivos("Seus ingressos", "Toque no ingresso para abrir ou baixar o arquivo.", [...exp.ingressos_mp, ...exp.ingressos_trem], "Abrir / baixar ingresso");
  arquivos("Ingressos", "Toque no ingresso para abrir ou baixar o arquivo.", exp.ingressos_gerais, "Abrir / baixar ingresso");
  arquivos("Seu voucher de voo", "Toque no voucher para abrir ou baixar o arquivo.", exp.vouchers_voo, "Abrir / baixar voucher");
  arquivos("Seu cartão de embarque", "Toque no cartão para abrir ou baixar o arquivo.", exp.cartoes_embarque, "Abrir / baixar cartão");
  arquivos("Seguro viagem", "Toque no seguro para abrir ou baixar o arquivo.", exp.seguros, "Abrir / baixar seguro");

  // ===== ENCERRAMENTO =====
  conteudo.push({ text: " ", pageBreak: "before" });
  conteudo.push(...fundo(pega(fecho)));
  conteudo.push({
    absolutePosition: { x: 54, y: 90 },
    stack: [
      ...(logoCirc ? [{ image: logoCirc.data, width: 122, alignment: "center" }] : []),
      { canvas: [{ type: "rect", x: (A4.w - 108) / 2 - 27, y: 0, w: 54, h: 3, color: LIME }], margin: [0, 22, 0, 22] },
      { text: "Explorando o extraordinário.\nPlanejando o inesquecível.", italics: true, fontSize: 18, color: OFF, alignment: "center", lineHeight: 1.3 },
      { text: "Boa viagem!", bold: true, fontSize: 22, color: LIME, alignment: "center", margin: [0, 20, 0, 0] },
    ],
    width: A4.w - 108,
  });
  conteudo.push({
    absolutePosition: { x: 54, y: A4.h - 120 },
    stack: [
      { text: "@setuforeuvouviagens", bold: true, fontSize: 10, color: GREEN_SOFT, characterSpacing: 1, alignment: "center" },
      {
        text: `Este material é de uso exclusivo dos participantes desta ${exp.tipo === "pacote" ? "viagem" : "expedição"} da\nSe Tu For, Eu Vou! — Viagens. As informações podem sofrer ajustes; acompanhe o portal e o grupo oficial.`,
        fontSize: 7.5, color: GREEN_SOFT, alignment: "center", margin: [0, 12, 0, 0], lineHeight: 1.4,
      },
    ],
    width: A4.w - 108,
  });

  const doc = {
    pageSize: "A4",
    pageMargins: [MARGEM.x, MARGEM.top, MARGEM.x, MARGEM.bottom],
    info: { title: `Viagem — ${exp.nome}`, author: "Se Tu For, Eu Vou" },
    defaultStyle: { font: "Roboto", fontSize: 10, color: INK },
    background: (pagina: number) => ({ canvas: [{ type: "rect", x: 0, y: 0, w: A4.w, h: A4.h, color: pagina === 1 ? DARK : OFF }] }),
    header: (pagina: number, total: number) => (pagina === 1 || pagina === total ? null : {
      margin: [MARGEM.x, 20, MARGEM.x, 0],
      stack: [
        { columns: [logoTeal ? { image: logoTeal.data, width: 74 } : { text: "Se Tu For, Eu Vou!", fontSize: 9, color: DARK }, { text: exp.nome, fontSize: 8, color: MUTED, alignment: "right", margin: [0, 4, 0, 0] }] },
        { canvas: [{ type: "line", x1: 0, y1: 6, x2: LARG, y2: 6, lineWidth: 1, lineColor: GREEN_SOFT }] },
      ],
    }),
    footer: (pagina: number, total: number) => (pagina === 1 || pagina === total ? null : {
      margin: [MARGEM.x, 8, MARGEM.x, 0],
      stack: [
        { canvas: [{ type: "line", x1: 0, y1: 0, x2: LARG, y2: 0, lineWidth: 1, lineColor: GREEN_SOFT }] },
        { columns: [{ text: "Se Tu For, Eu Vou! · Viagens", fontSize: 8, color: MUTED }, { text: `${pagina} / ${total}`, fontSize: 8, color: MUTED, alignment: "right" }], margin: [0, 6, 0, 0] },
      ],
    }),
    content: conteudo,
    styles: {
      secaoTitulo: { bold: true, fontSize: 19, color: DARK },
      secaoHint: { fontSize: 8.5, color: MUTED, margin: [0, 3, 0, 0], lineHeight: 1.3 },
      itemTitulo: { bold: true, fontSize: 11, color: DARK },
      meta: { fontSize: 9, color: MUTED, margin: [0, 2, 0, 0] },
      texto: { fontSize: 10, color: INK, margin: [0, 4, 0, 0], lineHeight: 1.35 },
      chip: { bold: true, fontSize: 8.5, color: DARK },
      vazio: { italics: true, fontSize: 9, color: MUTED },
      capaRot: { bold: true, fontSize: 7, color: GREEN_SOFT, characterSpacing: 1.5, margin: [0, 0, 0, 3] },
      fatoRot: { bold: true, fontSize: 7, color: LIME, characterSpacing: 1.2, margin: [0, 0, 0, 3] },
    },
  };
  // A última página (encerramento) recebe o fundo escuro pelo próprio conteúdo (fundo()).
  return new Promise<Blob>((ok, falha) => {
    try { pdfMake.createPdf(doc).getBlob(ok); } catch (e) { falha(e); }
  });
}
