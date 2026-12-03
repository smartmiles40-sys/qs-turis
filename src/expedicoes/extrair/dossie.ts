// src/expedicoes/extrair/dossie.ts
// "Extrair dados p/ Claude" (porte do 565d5fd do app antigo — lib/extrair/dossie.ts).
// Monta um DOSSIÊ em Markdown de uma expedição/pacote (ou de UM passageiro) pro time
// de Relacionamento colar na Claude e fazer o double check: roteiro dia a dia × voos ×
// passeios/ingressos × hospedagens/rooming × vouchers × documentos de cada passageiro.
//
// PURO: recebe os dados já lidos (ver carregar.ts) e devolve o texto + a lista de
// arquivos (id + caminho no ZIP). Sem imports de runtime — testável no node.
import type {
  ArquivoRow, ExpedicaoInfoRow, ExpedicaoPasseioRow, ExpedicaoRow, ExpedicaoVooRow, ExtensaoRow, GrupoExpedicaoRow,
  PassageiroRequisitoRow, PassageiroRow, PasseioOpcionalRow, QuartoRow, RoteiroDiaRow, RoteiroLiderDiaRow, SaudePassageiro,
} from "../lib/database";
import type { ResultadoProntidao } from "../lib/prontidao/regras";

export type ArquivoDoPacote = { id: string; caminho: string; tamanho: number | null; storage_path: string };

export type DossieClaude = {
  nomeBase: string; // nome do .md / .zip
  markdown: string;
  arquivos: ArquivoDoPacote[];
  /** Arquivos pessoais (passaporte, vacina, documentos pessoais) — o ZIP pode omitir. */
  idsPessoais: string[];
};

export type DadosDossie = {
  exp: ExpedicaoRow;
  /** Todos os passageiros da expedição (inclusive cancelados). */
  todosPax: PassageiroRow[];
  /** Quando vem, o dossiê é de UM passageiro (o que ele vê no portal). */
  passageiroId?: string | null;
  roteiro: RoteiroDiaRow[];
  voos: ExpedicaoVooRow[];
  passeios: ExpedicaoPasseioRow[];
  info: ExpedicaoInfoRow[];
  opcionais: PasseioOpcionalRow[];
  compras: { passageiro_id: string; passeio_opcional_id: string }[];
  extensoes: ExtensaoRow[];
  contratacoesExtensao: { passageiro_id: string; extensao_id: string }[];
  roteiroLider: RoteiroLiderDiaRow[];
  quartos: QuartoRow[];
  alocacoes: { passageiro_id: string; quarto_id: string }[];
  requisitos: Pick<PassageiroRequisitoRow, "id" | "passageiro_id" | "tipo" | "arquivo_id" | "validade">[];
  /** Resultado do motor de prontidão por passageiro (avaliarProntidao). */
  prontidao: Map<string, ResultadoProntidao>;
  /** Arquivos da expedição + os citados por id que moram em outra expedição (passaporte/vacina). */
  arquivos: ArquivoRow[];
  /** ids de arquivos que são fotos do roteiro (ficam fora da lista de documentos). */
  fotosIds: string[];
  grupos: GrupoExpedicaoRow[];
  marcadorDocLider: string;
  agora: Date;
};

// ── formatação ───────────────────────────────────────────────────────────────
const SEMANA = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const pad = (n: number) => String(n).padStart(2, "0");
function dataUTC(iso: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return null;
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
}
export function dt(iso: string | null | undefined): string {
  if (!iso) return "sem data";
  const d = dataUTC(iso);
  if (!d) return iso;
  return `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} (${SEMANA[d.getUTCDay()]})`;
}
const ddmm = (iso: string) => { const d = dataUTC(iso); return d ? `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}` : iso; };
export function dtHora(iso: string | null | undefined): string {
  if (!iso) return "—";
  if (iso.length <= 10) { const d = dataUTC(iso); return d ? `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}` : iso; }
  // Com fuso (timestamptz) → hora de São Paulo; sem fuso → hora "de parede" como foi digitada.
  if (/(Z|[+-]\d{2}:?\d{2})$/.test(iso)) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    const p = Object.fromEntries(new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(d).map((x) => [x.type, x.value]));
    return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}`;
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(iso);
  return m ? `${m[3]}/${m[2]}/${m[1]} ${m[4]}:${m[5]}` : iso;
}
export function diasEntre(deIso: string, ateIso: string): number {
  const a = dataUTC(deIso), b = dataUTC(ateIso);
  if (!a || !b) return 0;
  return Math.round((b.getTime() - a.getTime()) / 86_400_000);
}
function maisMeses(iso: string, meses: number): string {
  const d = dataUTC(iso);
  if (!d) return iso;
  d.setUTCMonth(d.getUTCMonth() + meses);
  return d.toISOString().slice(0, 10);
}
const txt = (v: unknown) => (v == null || String(v).trim() === "" ? "—" : String(v).trim());
const cel = (v: unknown) => txt(v).replace(/\|/g, "/").replace(/\s*\n\s*/g, " · ");
export const slug = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^\w.\- ]+/g, "").replace(/\s+/g, " ").trim().slice(0, 80) || "arquivo";
const pastaCategoria = (c: string) => slug(c).replace(/ /g, "-").toLowerCase();
const SEMAFORO_TXT: Record<string, string> = { ok: "✅ OK", atencao: "⚠️ atenção", bloqueio: "❌ bloqueio", na: "n/a" };

function agrupar<K, V>(lista: V[], chave: (v: V) => K): Map<K, V[]> {
  const m = new Map<K, V[]>();
  for (const v of lista) { const k = chave(v); const a = m.get(k); if (a) a.push(v); else m.set(k, [v]); }
  return m;
}

// ── montagem ─────────────────────────────────────────────────────────────────
export function montarDossie(d: DadosDossie): DossieClaude | null {
  const { exp, todosPax, roteiro, voos, passeios, info, opcionais, extensoes, quartos, grupos } = d;
  const modoPax = !!d.passageiroId;
  const paxAtivos = todosPax.filter((p) => p.status_reserva !== "Cancelado");
  const pax = modoPax ? todosPax.filter((p) => p.id === d.passageiroId) : paxAtivos;
  if (modoPax && !pax.length) return null;

  const arqPorId = new Map(d.arquivos.map((a) => [a.id, a]));
  const extPorId = new Map(extensoes.map((e) => [e.id, e]));
  const grupoPorId = new Map(grupos.map((g) => [g.id, g]));
  const paxPorId = new Map(todosPax.map((p) => [p.id, p]));
  const quartoPorId = new Map(quartos.map((q) => [q.id, q]));
  const fotosIds = new Set(d.fotosIds);
  const extDoPax = new Map<string, Set<string>>();
  for (const c of d.contratacoesExtensao) (extDoPax.get(c.passageiro_id) ?? extDoPax.set(c.passageiro_id, new Set()).get(c.passageiro_id)!).add(c.extensao_id);
  const comprasDoPax = new Map<string, Set<string>>();
  for (const c of d.compras) (comprasDoPax.get(c.passageiro_id) ?? comprasDoPax.set(c.passageiro_id, new Set()).get(c.passageiro_id)!).add(c.passeio_opcional_id);
  const reqsDoPax = agrupar(d.requisitos, (r) => r.passageiro_id);
  const quartosDoPax = new Map<string, QuartoRow[]>();
  const paxDoQuarto = new Map<string, string[]>();
  for (const a of d.alocacoes) {
    const q = quartoPorId.get(a.quarto_id);
    if (!q) continue;
    (quartosDoPax.get(a.passageiro_id) ?? quartosDoPax.set(a.passageiro_id, []).get(a.passageiro_id)!).push(q);
    (paxDoQuarto.get(q.id) ?? paxDoQuarto.set(q.id, []).get(q.id)!).push(a.passageiro_id);
  }

  // Arquivos do pacote (ZIP)
  const arquivos: ArquivoDoPacote[] = [];
  const idsPessoais = new Set<string>();
  const caminhoPorId = new Map<string, string>();
  const usados = new Set<string>();
  const registrar = (id: string | null | undefined, pasta: string, pessoal = false): string | null => {
    if (!id) return null;
    const ja = caminhoPorId.get(id);
    if (ja) return ja;
    const a = arqPorId.get(id);
    if (!a) return null;
    const nome = slug(a.nome);
    let caminho = `${pasta}/${nome}`;
    for (let n = 2; usados.has(caminho.toLowerCase()); n++) {
      const ponto = nome.lastIndexOf(".");
      caminho = ponto > 0 ? `${pasta}/${nome.slice(0, ponto)} (${n})${nome.slice(ponto)}` : `${pasta}/${nome} (${n})`;
    }
    usados.add(caminho.toLowerCase());
    caminhoPorId.set(id, caminho);
    arquivos.push({ id, caminho, tamanho: a.tamanho_bytes, storage_path: a.storage_path });
    if (pessoal) idsPessoais.add(id);
    return caminho;
  };
  const ref = (id: string | null | undefined, pasta: string, pessoal = false) => {
    if (!id) return "⚠️ NÃO anexado";
    const c = registrar(id, pasta, pessoal);
    const a = arqPorId.get(id);
    if (!c || !a) return "⚠️ anexo apontado mas arquivo não encontrado";
    return `📎 "${a.nome}" → \`${c}\``;
  };

  // Segmentos (mesma regra do portal ExpedAmigo)
  const p0 = modoPax ? pax[0] : null;
  const minhasExt = p0 ? extDoPax.get(p0.id) ?? new Set<string>() : null;
  const veSegmento = (extId: string | null, apenasSemExt: boolean) => {
    if (!minhasExt) return true; // visão da expedição: mostra tudo, marcado
    if (extId) return minhasExt.has(extId);
    if (apenasSemExt) return minhasExt.size === 0;
    return true;
  };
  const temVooProprio = p0 ? voos.some((v) => v.passageiro_id === p0.id) : false;
  const veVoo = (v: ExpedicaoVooRow) => {
    if (!p0) return true;
    if (temVooProprio) return v.passageiro_id === p0.id;
    if (v.passageiro_id) return false;
    if (p0.aereo_proprio) return false; // comprou o aéreo por conta própria → não vê voo de grupo
    if (v.grupo_id && p0.grupo_id !== v.grupo_id) return false;
    return veSegmento(v.extensao_id, !!v.apenas_sem_extensao);
  };
  const rotSegmento = (extId: string | null, apenasSemExt: boolean) =>
    extId ? ` [Extensão: ${extPorId.get(extId)?.nome ?? "?"}]` : apenasSemExt ? " [só p/ quem NÃO fez extensão]" : "";

  const roteiroVisivel = roteiro.filter((r) => veSegmento(r.extensao_id, !!r.apenas_sem_extensao));
  const voosVisiveis = voos.filter(veVoo);

  // Alertas automáticos
  const alertas: string[] = [];
  const emb = exp.data_embarque, ret = exp.data_retorno;
  if (!roteiroVisivel.length) alertas.push("Roteiro dia a dia está VAZIO no sistema.");
  for (const r of roteiroVisivel) {
    if (!r.data) alertas.push(`Dia ${r.dia} ("${r.titulo}") está sem data.`);
    else if ((r.data < emb || r.data > ret) && !r.extensao_id)
      alertas.push(`Dia ${r.dia} (${dt(r.data)}) está FORA do período da viagem (${dt(emb)} → ${dt(ret)}).`);
  }
  const datasUnicas = [...new Set(roteiroVisivel.filter((r) => !r.extensao_id && r.data).map((r) => r.data!.slice(0, 10)))].sort();
  for (let i = 1; i < datasUnicas.length; i++) {
    if (diasEntre(datasUnicas[i - 1], datasUnicas[i]) > 1) alertas.push(`Buraco no roteiro: nenhum dia entre ${dt(datasUnicas[i - 1])} e ${dt(datasUnicas[i])}.`);
  }
  const ultimoDia = datasUnicas[datasUnicas.length - 1];
  for (const r of roteiroVisivel) {
    if (!r.hospedagem?.trim() && r.data && r.data.slice(0, 10) !== ultimoDia && !r.extensao_id && !r.apenas_sem_extensao)
      alertas.push(`Dia ${r.dia} (${dt(r.data)}) sem hospedagem informada no roteiro.`);
  }
  if (exp.tipo !== "pacote" && !exp.hospedagem_voucher_arquivo_id) alertas.push("Voucher da HOSPEDAGEM (único da expedição) não anexado.");
  for (const e of extensoes) {
    if (minhasExt && !minhasExt.has(e.id)) continue;
    if (!e.hospedagem_voucher_arquivo_id) alertas.push(`Extensão "${e.nome}" sem voucher de hospedagem.`);
  }
  for (const v of voosVisiveis) if (!v.arquivo_id) alertas.push(`Voo "${v.trecho}" sem voucher/bilhete anexado.`);
  for (const ps of passeios) if (!ps.arquivo_id) alertas.push(`Passeio/ingresso "${ps.nome}" sem voucher anexado.`);
  for (const p of pax) {
    if (!p.passaporte_arquivo_id) alertas.push(`${p.nome_completo}: passaporte (foto/PDF) não anexado.`);
    if (!p.validade_passaporte) alertas.push(`${p.nome_completo}: validade do passaporte não informada.`);
    else if (p.validade_passaporte.slice(0, 10) < maisMeses(ret, 6))
      alertas.push(`${p.nome_completo}: passaporte vence em ${dt(p.validade_passaporte)} — menos de 6 meses após o retorno.`);
    if (quartos.length && !(quartosDoPax.get(p.id)?.length)) alertas.push(`${p.nome_completo}: não está alocado em nenhum quarto do rooming.`);
    const pr = d.prontidao.get(p.id);
    if (pr && pr.prontidao !== "Apto") alertas.push(`${p.nome_completo}: prontidão "${pr.prontidao}".`);
  }

  // Markdown
  const L: string[] = [];
  const titulo = modoPax ? `${pax[0].nome_completo} — ${exp.nome}` : exp.nome;
  const a = d.agora;
  L.push(`# Dossiê para conferência — ${titulo}`, "");
  L.push(`> Gerado em ${pad(a.getDate())}/${pad(a.getMonth() + 1)}/${a.getFullYear()} ${pad(a.getHours())}:${pad(a.getMinutes())} pelo QS (Expedições — Se Tu For, Eu Vou).`);
  L.push(`> ${modoPax ? "Visão de UM passageiro (exatamente o que ele vê no ExpedAmigo)." : `Visão ${exp.tipo === "pacote" ? "do pacote" : "da expedição"} inteira — ${pax.length} passageiro(s) ativo(s).`}`, "");
  L.push("## 🤖 Instruções para a Claude", "");
  L.push("Você é a conferente de operações da agência. Abaixo estão TODOS os dados cadastrados no sistema para esta viagem. Se eu anexar arquivos (vouchers, bilhetes, passaportes), eles estão referenciados pelo caminho `pasta/arquivo` ao lado de cada item. Faça um double check completo e me devolva:", "");
  L.push("1. **Roteiro × hospedagem:** cada noite do roteiro tem hotel? As datas de check-in/check-out do rooming e dos vouchers de hospedagem batem com os dias do roteiro (cidade e data)?");
  L.push("2. **Roteiro × voos:** os voos (data, horário, origem/destino) batem com os dias de deslocamento do roteiro? A chegada permite cumprir o programa do dia?");
  L.push("3. **Roteiro × passeios/ingressos:** cada passeio/ingresso tem voucher, e a data do voucher bate com o dia do roteiro?");
  L.push("4. **Vouchers × cadastro:** nomes dos passageiros nos vouchers/bilhetes batem com o nome do passaporte? Quantidade de pessoas/quartos confere? Localizadores conferem?");
  L.push("5. **Documentos por passageiro:** passaporte válido (≥ 6 meses após o retorno), vistos/vacinas/seguro exigidos, tudo anexado?");
  L.push("6. **Extensões e opcionais:** quem contratou extensão/passeio opcional tem os dias, voos e hospedagem correspondentes?", "");
  L.push("Responda em português, em forma de lista: **✅ OK**, **⚠️ Divergência** (diga onde e o que está diferente) e **❌ Falta** (o que não existe). Termine com um resumo do que precisa ser corrigido, por prioridade. Não invente dados: se algo não estiver no texto nem nos anexos, diga que não dá pra conferir.", "");

  L.push("## 🚨 Alertas automáticos do sistema", "");
  L.push(alertas.length ? alertas.map((x) => `- ${x}`).join("\n") : "- Nenhum alerta automático.", "");

  L.push("## 1. Dados gerais", "");
  L.push(`- **Nome:** ${exp.nome}`);
  L.push(`- **Código:** ${exp.codigo} · **Tipo:** ${exp.tipo === "pacote" ? "Pacote personalizado" : "Expedição em grupo"} · **Status:** ${exp.status}`);
  L.push(`- **Destino:** ${exp.destino}`);
  L.push(`- **Embarque:** ${dt(emb)} · **Retorno:** ${dt(ret)} (${diasEntre(emb, ret) + 1} dias)`);
  if (!modoPax) L.push(`- **Passageiros ativos:** ${paxAtivos.length} (planejados: ${exp.pax_planejados})`);
  if (grupos.length) L.push(`- **Subgrupos:** ${grupos.map((g) => `${g.nome}${g.data_embarque ? ` (${dt(g.data_embarque)} → ${dt(g.data_retorno)})` : ""}`).join(", ")}`);
  if (exp.observacoes) L.push(`- **Observações:** ${exp.observacoes}`);
  L.push("");

  L.push("## 2. Roteiro dia a dia (o que o passageiro vê no portal)", "");
  if (!roteiroVisivel.length) L.push("_Sem roteiro cadastrado._", "");
  for (const r of roteiroVisivel) {
    const ofertas = opcionais.filter((o) => o.roteiro_dia_id === r.id);
    const comprado = p0 ? ofertas.find((o) => comprasDoPax.get(p0.id)?.has(o.id) && o.tipo !== "adicional") : null;
    L.push(`### Dia ${r.dia} — ${dt(r.data)} — ${r.titulo}${modoPax ? "" : rotSegmento(r.extensao_id, !!r.apenas_sem_extensao)}`);
    L.push(`- **Cidade:** ${txt(r.cidade)} · **Refeições:** ${txt(r.refeicoes)} · **Hospedagem:** ${txt(r.hospedagem)}`);
    if (comprado) L.push(`- **Este passageiro ADQUIRIU o opcional "${txt(comprado.titulo)}" — o dia é substituído por ele:** ${txt(comprado.descricao)}`);
    if (r.descricao?.trim()) L.push(`- **Programa:** ${r.descricao.trim().replace(/\n+/g, " ")}`);
    for (const o of ofertas) {
      const comprou = p0 ? comprasDoPax.get(p0.id)?.has(o.id) : null;
      const quem = !p0 ? pax.filter((p) => comprasDoPax.get(p.id)?.has(o.id)).map((p) => p.nome_completo) : [];
      L.push(`- Passeio ${o.tipo === "adicional" ? "adicional" : "opcional"}: **${txt(o.titulo)}**${p0 ? (comprou ? " — ✅ adquirido" : " — não adquirido") : ` — adquiriram: ${quem.length ? quem.join(", ") : "ninguém"}`}`);
    }
    L.push("");
  }

  L.push("## 3. Voos", "");
  if (p0?.aereo_proprio && !temVooProprio) L.push("_Este passageiro COMPROU O PRÓPRIO AÉREO — os voos de grupo não aparecem pra ele no portal._", "");
  if (!voosVisiveis.length) L.push("_Nenhum voo cadastrado._");
  else {
    L.push("| Trecho | Cia / Voo | Origem → Destino | Partida | Chegada | Localizador | Para quem | Obs. | Voucher |");
    L.push("|---|---|---|---|---|---|---|---|---|");
    for (const v of voosVisiveis) {
      const quem = v.passageiro_id
        ? `Individual: ${paxPorId.get(v.passageiro_id)?.nome_completo ?? "?"}`
        : [v.grupo_id ? `Grupo ${grupoPorId.get(v.grupo_id)?.nome ?? "?"}` : "Todos", rotSegmento(v.extensao_id, !!v.apenas_sem_extensao).trim()].filter(Boolean).join(" ");
      L.push(`| ${cel(v.trecho)} | ${cel([v.companhia, v.numero_voo].filter(Boolean).join(" "))} | ${cel(v.origem)} → ${cel(v.destino)} | ${dtHora(v.partida)} | ${dtHora(v.chegada)} | ${cel(v.localizador)} | ${cel(quem)} | ${cel(v.observacoes)} | ${cel(ref(v.arquivo_id, "expedicao/voos"))} |`);
    }
  }
  L.push("");

  L.push("## 4. Passeios e ingressos", "");
  if (!passeios.length) L.push("_Nenhum passeio cadastrado._");
  else {
    L.push("| Passeio | Data | Horário | Local | Observações | Voucher |");
    L.push("|---|---|---|---|---|---|");
    for (const ps of passeios)
      L.push(`| ${cel(ps.nome)} | ${dt(ps.data)} | ${cel(ps.horario)} | ${cel(ps.local)} | ${cel(ps.observacoes)} | ${cel(ref(ps.arquivo_id, "expedicao/passeios"))} |`);
  }
  L.push("");

  L.push("## 5. Hospedagem", "");
  L.push(`- **Voucher da hospedagem (grupo):** ${ref(exp.hospedagem_voucher_arquivo_id, "expedicao/hospedagem")}`);
  for (const e of extensoes) {
    if (minhasExt && !minhasExt.has(e.id)) continue;
    L.push(`- **Voucher da hospedagem — extensão "${e.nome}":** ${ref(e.hospedagem_voucher_arquivo_id, "expedicao/hospedagem")}`);
  }
  const hoteis = agrupar(quartos, (q) => `${q.hotel_cidade ?? "Hotel sem nome"}|${q.check_in ?? ""}|${q.check_out ?? ""}|${q.extensao_id ?? ""}`);
  const hoteisOrd = [...hoteis.values()].sort((x, y) => (x[0].check_in ?? "").localeCompare(y[0].check_in ?? ""));
  if (hoteisOrd.length) {
    L.push("", "**Hotéis no rooming:**", "");
    L.push("| Hotel / cidade | Check-in | Check-out | Noites | Quartos | Pessoas alocadas |");
    L.push("|---|---|---|---|---|---|");
    for (const qs of hoteisOrd) {
      const q = qs[0];
      if (p0 && !qs.some((x) => paxDoQuarto.get(x.id)?.includes(p0.id))) continue;
      const noites = q.check_in && q.check_out ? diasEntre(q.check_in, q.check_out) : null;
      const pessoas = qs.reduce((s, x) => s + (paxDoQuarto.get(x.id)?.length ?? 0), 0);
      const tipos = [...agrupar(qs, (x) => x.tipo as string).entries()].map(([t, l]) => `${l.length} ${t}`).join(", ");
      L.push(`| ${cel(q.hotel_cidade)}${q.extensao_id ? ` [Extensão: ${extPorId.get(q.extensao_id)?.nome ?? "?"}]` : ""} | ${dt(q.check_in)} | ${dt(q.check_out)} | ${noites ?? "—"} | ${tipos} | ${pessoas} |`);
    }
  } else {
    L.push("- _Rooming sem quartos cadastrados._");
  }
  const hospRoteiro = roteiroVisivel.filter((r) => r.hospedagem?.trim());
  if (hospRoteiro.length) {
    L.push("", "**Hospedagem por noite segundo o roteiro:** " + hospRoteiro.map((r) => `${r.data ? ddmm(r.data) : `Dia ${r.dia}`}: ${r.hospedagem!.trim()}`).join(" · "));
  }
  L.push("");

  if (extensoes.length) {
    L.push("## 6. Extensões", "");
    for (const e of extensoes) {
      if (minhasExt && !minhasExt.has(e.id)) continue;
      const quem = pax.filter((p) => extDoPax.get(p.id)?.has(e.id)).map((p) => p.nome_completo);
      L.push(`- **${e.nome}**${e.descricao ? ` — ${e.descricao.replace(/\n+/g, " ")}` : ""}${modoPax ? "" : ` · contrataram (${quem.length}): ${quem.join(", ") || "ninguém"}`}`);
    }
    if (minhasExt && minhasExt.size === 0) L.push("- Este passageiro NÃO contratou extensão.");
    L.push("");
  }

  if (info.length) {
    L.push("## 7. Informações do destino (portal)", "");
    for (const i of info) {
      L.push(`- **${i.titulo}:** ${txt(i.conteudo).replace(/\n+/g, " ").slice(0, 600)}`);
      if (i.arquivo_id) L.push(`  - ${i.arquivo_label || "Anexo"}: ${ref(i.arquivo_id, "expedicao/informacoes")}`);
      if (i.arquivo_id_2) L.push(`  - ${i.arquivo_label_2 || "Anexo 2"}: ${ref(i.arquivo_id_2, "expedicao/informacoes")}`);
    }
    L.push("");
  }

  if (!modoPax && d.roteiroLider.length) {
    L.push("## 8. Roteiro do Líder (operacional)", "");
    for (const r of d.roteiroLider) {
      L.push(`### Dia ${r.dia} — ${dt(r.data)}${r.local ? ` — ${r.local}` : ""}${r.fase ? ` (${r.fase})` : ""}`);
      if (r.programacao?.trim()) L.push(`- **Programação:** ${r.programacao.trim().replace(/\n+/g, " · ")}`);
      if (r.lideres_ativos) L.push(`- **Líderes:** ${r.lideres_ativos} · **Pax:** ${txt(r.pax)}`);
      if (r.alerta_nivel) L.push(`- **Alerta ${r.alerta_nivel}:** ${txt(r.alerta_texto)} → ${txt(r.alerta_acao)} (${txt(r.alerta_responsavel)})`);
      if (r.observacoes?.trim()) L.push(`- **Obs.:** ${r.observacoes.trim().replace(/\n+/g, " ")}`);
      for (const aid of r.arquivo_ids ?? []) L.push(`- Voucher/doc do dia: ${ref(aid, "expedicao/lider")}`);
    }
    L.push("");
  }

  L.push(`## ${modoPax ? "9. Passageiro" : `9. Passageiros (${pax.length})`}`, "");
  const opcPorId = new Map(opcionais.map((o) => [o.id, o]));
  for (const p of [...pax].sort((x, y) => x.nome_completo.localeCompare(y.nome_completo, "pt-BR"))) {
    const pasta = `passageiros/${slug(p.nome_completo)}`;
    L.push(`### ${p.nome_completo}`);
    L.push(`- **Tipo:** ${p.tipo} · **Reserva:** ${p.status_reserva}${p.grupo_id ? ` · **Grupo:** ${grupoPorId.get(p.grupo_id)?.nome ?? "?"}` : ""}`);
    L.push(`- **Passaporte:** nº ${txt(p.passaporte)} · validade ${dt(p.validade_passaporte)} · **Nascimento:** ${dt(p.data_nascimento)}`);
    L.push(`- **Anexo do passaporte:** ${ref(p.passaporte_arquivo_id, `${pasta}/passaporte`, true)}`);
    if (p.aereo_proprio) L.push("- **Compra o próprio aéreo** (não comprou a passagem com a agência).");
    if (p.companhia_aerea || p.localizador) L.push(`- **Aéreo (reserva):** ${txt(p.companhia_aerea)} · localizador ${txt(p.localizador)}`);
    if (p.voo_nacional_necessario) L.push("- **Precisa de voo nacional de conexão.**");
    const s: SaudePassageiro = p.saude ?? {};
    const restr = [p.restricoes_alimentares, s.restricao_alimentar === "Sim" ? s.restricao_alimentar_qual : null, s.alergia_alimentar === "Sim" ? `alergia: ${s.alergia_alimentar_qual ?? ""}` : null]
      .filter((x) => x && String(x).trim());
    if (restr.length) L.push(`- **Restrições alimentares:** ${restr.join(" · ")}`);
    if (s.limitacao_fisica === "Sim") L.push(`- **Limitação física:** ${txt(s.limitacao_fisica_qual)}`);
    const ex = [...(extDoPax.get(p.id) ?? [])].map((id) => extPorId.get(id)?.nome ?? "?");
    if (extensoes.length) L.push(`- **Extensões contratadas:** ${ex.length ? ex.join(", ") : "nenhuma"}`);
    const op = [...(comprasDoPax.get(p.id) ?? [])].map((id) => opcPorId.get(id)?.titulo ?? "?");
    if (opcionais.length) L.push(`- **Passeios opcionais adquiridos:** ${op.length ? op.join(", ") : "nenhum"}`);
    const qs = [...(quartosDoPax.get(p.id) ?? [])].sort((x, y) => (x.check_in ?? "").localeCompare(y.check_in ?? ""));
    if (qs.length) {
      L.push("- **Quartos:**");
      for (const q of qs) {
        const comQuem = (paxDoQuarto.get(q.id) ?? []).filter((id) => id !== p.id).map((id) => paxPorId.get(id)?.nome_completo ?? "?");
        L.push(`  - ${txt(q.hotel_cidade)} · quarto ${q.numero} (${q.tipo}) · ${dt(q.check_in)} → ${dt(q.check_out)}${comQuem.length ? ` · divide com: ${comQuem.join(", ")}` : " · sozinho"}`);
      }
    } else if (quartos.length) {
      L.push("- **Quartos:** ⚠️ não alocado no rooming");
    }
    if (p.acompanhante_nome) L.push(`- **Acompanhante declarado:** ${p.acompanhante_nome}${p.acompanhante_divide_quarto ? ` (divide quarto: ${p.acompanhante_divide_quarto})` : ""}`);
    const vooProprio = voos.filter((v) => v.passageiro_id === p.id);
    if (vooProprio.length && !modoPax) L.push(`- **Voos individuais:** ${vooProprio.map((v) => `${v.trecho} (${dtHora(v.partida)})`).join(" · ")}`);

    const pr = d.prontidao.get(p.id);
    if (pr) {
      const reqs = reqsDoPax.get(p.id) ?? [];
      L.push(`- **Prontidão para embarque:** ${pr.prontidao}`);
      for (const c of pr.checagens) {
        const inst = reqs.find((r) => r.id === c.requisito_id || r.tipo === c.tipo);
        const anexo = inst?.arquivo_id ? ` · ${ref(inst.arquivo_id, `${pasta}/requisitos`, c.tipo === "Vacina")}` : "";
        L.push(`  - ${c.descricao} (${c.obrigatoriedade}${c.bloqueia_embarque ? ", bloqueia" : ""}): **${SEMAFORO_TXT[c.semaforo] ?? c.semaforo}** — ${c.detalhe}${inst?.validade ? ` · validade ${dt(inst.validade)}` : ""}${anexo}`);
      }
    }
    const docs = [...arqPorId.values()]
      .filter((x) => x.passageiro_id === p.id && !fotosIds.has(x.id) && x.id !== p.foto_arquivo_id)
      .sort((x, y) => x.categoria.localeCompare(y.categoria) || x.nome.localeCompare(y.nome));
    if (docs.length) {
      L.push("- **Documentos anexados:**");
      for (const x of docs) {
        const c = registrar(x.id, `${pasta}/${pastaCategoria(x.categoria)}`, x.categoria === "Documentos pessoais");
        const exib = x.categoria === "Vouchers" && x.descricao?.trim() ? ` (no portal: "${x.descricao.trim()}")` : "";
        L.push(`  - [${x.categoria}] "${x.nome}"${exib} → \`${c}\``);
      }
    } else {
      L.push("- **Documentos anexados:** nenhum");
    }
    if (p.observacoes?.trim()) L.push(`- **Observações:** ${p.observacoes.trim().replace(/\n+/g, " ")}`);
    L.push("");
  }

  if (!modoPax) {
    const soltos = d.arquivos.filter((x) => x.expedicao_id === exp.id && x.passageiro_id == null && !fotosIds.has(x.id) && !caminhoPorId.has(x.id) && x.descricao !== d.marcadorDocLider);
    if (soltos.length) {
      L.push("## 10. Outros arquivos da expedição (nível grupo)", "");
      for (const x of soltos) L.push(`- [${x.categoria}] "${x.nome}" → \`${registrar(x.id, `expedicao/${pastaCategoria(x.categoria)}`)}\``);
      L.push("");
    }
    const docsLider = d.arquivos.filter((x) => x.expedicao_id === exp.id && x.passageiro_id == null && x.descricao === d.marcadorDocLider);
    if (docsLider.length) {
      L.push("**Documentos da Área do Líder:** " + docsLider.map((x) => `"${x.nome}" → \`${registrar(x.id, "expedicao/lider")}\``).join(" · "), "");
    }
  }

  L.push("---");
  L.push(`_${arquivos.length} arquivo(s) referenciado(s). No ZIP, este texto é o arquivo \`00-LEIA-PRIMEIRO-dossie.md\`._`);

  const nomeBase = slug(`conferencia ${exp.codigo}${modoPax ? ` ${pax[0].nome_completo}` : ""}`).replace(/ /g, "-");
  return { nomeBase, markdown: L.join("\n"), arquivos, idsPessoais: [...idsPessoais] };
}
