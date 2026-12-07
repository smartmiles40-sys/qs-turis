// api/_kanbanMapa.js
// -----------------------------------------------------------------------------
// KANBAN IGUAL AO BITRIX (07/12/2026) — as "traduções" Bitrix → QS.
//
// Só funções PURAS (sem rede, sem banco): recebem o que o Bitrix devolveu e
// montam as linhas de kb_funis / kb_etapas / kb_cartoes / kb_eventos. Por serem
// puras dá pra testar tudo sem internet (tests/kanban/mapa.test.ts).
//
// Quem chama a rede é o api/_kanbanSync.js (cron) e o api/_kanbanAcoes.js (botões).
// -----------------------------------------------------------------------------

/** Categoria do Bitrix → id do funil no QS. 0 = funil geral ("Comercial 1"). */
export function funilIdDe(categoria) {
  const n = Number(categoria ?? 0);
  return `bx-${Number.isFinite(n) ? n : 0}`;
}

/** ENTITY_ID do crm.status.list onde moram as colunas de cada funil. */
export function entidadeDasEtapas(categoria) {
  const n = Number(categoria ?? 0);
  return n === 0 ? 'DEAL_STAGE' : `DEAL_STAGE_${n}`;
}

/** SEMANTICS do Bitrix: 'S' = ganho, 'F' = perdido, resto (null/'P') = aberta. */
export function semanticaDe(sem) {
  const s = String(sem ?? '').toUpperCase();
  if (s === 'S' || s === 'SUCCESS') return 'ganho';
  if (s === 'F' || s === 'FAILURE') return 'perdido';
  return 'aberta';
}

/** Data do Bitrix ("2026-12-07T20:55:29+03:00") → ISO em UTC; vazio/ruim → null. */
export function dataBitrix(v) {
  if (v === null || v === undefined || v === '') return null;
  const d = new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** Número do Bitrix ("1234.50") → número; ruim → 0. */
export function numeroBitrix(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? Math.round(v * 100) / 100 : 0;
  let t = String(v ?? '').replace(/R\$|\s/g, '');
  // Com vírgula é o jeito brasileiro ("1.500,50"): ponto é milhar. Sem vírgula,
  // é o formato do Bitrix ("1500.50").
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  const n = Number(t);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

/**
 * O Bitrix (MySQL utf8 de 3 bytes) grava emoji como ":f09f939d:" — os bytes em
 * hexadecimal. Aqui volta a ser o emoji de verdade, pra linha do tempo ficar legível.
 */
export function textoBitrix(s) {
  if (s === null || s === undefined) return '';
  // Só sequências que começam como caractere de 3 ou 4 bytes (e2…, f0…) — assim
  // "10:30:" ou ":cafe:" nunca viram lixo (e o decoder estrito devolve o original).
  return String(s).replace(/:((?:e[0-9a-f]|f0)(?:[0-9a-f]{2}){2,3}):/gi, (inteiro, hex) => {
    try {
      const bytes = Buffer.from(hex, 'hex');
      const txt = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      return txt;
    } catch {
      return inteiro;
    }
  });
}

/** Só os UF_CRM_* com valor (null, '' e [] ficam de fora pra não inchar o banco). */
export function camposUfDe(deal) {
  const out = {};
  for (const [k, v] of Object.entries(deal || {})) {
    if (!k.startsWith('UF_CRM_')) continue;
    if (v === null || v === undefined || v === '') continue;
    if (Array.isArray(v) && v.length === 0) continue;
    out[k] = v;
  }
  return out;
}

/** "Fonte" legível: nome da fonte (SOURCE_ID → crm.status SOURCE) + descrição. */
export function fonteLegivel(sourceId, descricao, nomesDasFontes) {
  const id = String(sourceId ?? '').trim();
  const nome = id ? (nomesDasFontes?.get?.(id) || nomesDasFontes?.[id] || id) : '';
  const desc = String(descricao ?? '').trim();
  if (nome && desc && desc !== nome) return `${nome} — ${desc}`;
  return nome || desc || null;
}

/** Contato do Bitrix (crm.contact.list) → { nome, telefone, email }. */
export function contatoResumo(c) {
  if (!c) return { nome: null, telefone: null, email: null };
  const nome = [c.NAME, c.SECOND_NAME, c.LAST_NAME].map((x) => String(x ?? '').trim()).filter(Boolean).join(' ');
  const tel = Array.isArray(c.PHONE) ? c.PHONE.find((p) => p?.VALUE)?.VALUE : null;
  const mail = Array.isArray(c.EMAIL) ? c.EMAIL.find((p) => p?.VALUE)?.VALUE : null;
  return { nome: nome || null, telefone: tel ? String(tel) : null, email: mail ? String(mail) : null };
}

/** Funil do Bitrix → linha de kb_funis (SEM setores/ordem: esses são do QS). */
export function funilDaCategoria(cat) {
  return {
    id: funilIdDe(cat.ID),
    bitrix_category_id: Number(cat.ID),
    nome: String(cat.NAME || `Funil ${cat.ID}`),
    ativo: true,
  };
}

/** Linha do crm.status.list (ENTITY_ID DEAL_STAGE*) → linha de kb_etapas. */
export function etapaDoStatus(st, categoria) {
  const cat = st.CATEGORY_ID !== undefined && st.CATEGORY_ID !== null ? st.CATEGORY_ID : categoria;
  const cor = String(st.COLOR || st.EXTRA?.COLOR || '').trim();
  return {
    id: String(st.STATUS_ID),
    funil_id: funilIdDe(cat),
    nome: String(st.NAME || st.STATUS_ID),
    cor: /^#[0-9a-f]{6}$/i.test(cor) ? cor : null,
    ordem: Number(st.SORT) || 0,
    semantica: semanticaDe(st.SEMANTICS ?? st.EXTRA?.SEMANTICS),
    ativo: true,
  };
}

/**
 * Negócio do Bitrix → linha de kb_cartoes.
 *
 * ctx:
 *   contatos      Map(CONTACT_ID → contato do crm.contact.list)
 *   fontes        Map(SOURCE_ID → nome)
 *   usuarios      Map(id do usuário no Bitrix → uuid do qs_users)
 *   leads         Map(ID do negócio → uuid do qs_leads)
 *   agora         ISO (sincronizado_em)
 *
 * NÃO inclui campos_qs nem bitrix_erro: esses são do QS e o cron não pode apagar.
 */
export function cartaoDoNegocio(deal, ctx = {}) {
  const id = Number(deal.ID);
  const contatoId = deal.CONTACT_ID ? Number(deal.CONTACT_ID) : null;
  const c = contatoResumo(contatoId ? ctx.contatos?.get(String(contatoId)) : null);
  const resp = deal.ASSIGNED_BY_ID ? Number(deal.ASSIGNED_BY_ID) : null;
  return {
    bitrix_deal_id: id,
    funil_id: funilIdDe(deal.CATEGORY_ID),
    etapa_id: String(deal.STAGE_ID || ''),
    titulo: textoBitrix(deal.TITLE || `Negócio #${id}`),
    valor: numeroBitrix(deal.OPPORTUNITY),
    moeda: String(deal.CURRENCY_ID || 'BRL'),
    responsavel_bitrix_id: resp,
    responsavel_id: resp ? (ctx.usuarios?.get(String(resp)) || null) : null,
    // nome como está no Bitrix: aparece no cartão mesmo pra quem não tem usuário no QS (0500)
    responsavel_nome: resp ? (ctx.nomes?.get(String(resp)) || null) : null,
    contato_bitrix_id: contatoId,
    contato_nome: c.nome,
    telefone: c.telefone,
    email: c.email,
    fonte: fonteLegivel(deal.SOURCE_ID, deal.SOURCE_DESCRIPTION, ctx.fontes),
    lead_id: ctx.leads?.get(String(id)) || null,
    fechado: String(deal.CLOSED || 'N').toUpperCase() === 'Y',
    criado_em_bitrix: dataBitrix(deal.DATE_CREATE),
    etapa_desde: dataBitrix(deal.MOVED_TIME) || dataBitrix(deal.DATE_CREATE),
    modificado_em_bitrix: dataBitrix(deal.DATE_MODIFY),
    campos_bitrix: camposUfDe(deal),
    sincronizado_em: ctx.agora || new Date().toISOString(),
  };
}

/**
 * Item do crm.stagehistory.list → evento de kb_eventos (sem cartao_id ainda:
 * quem chama liga pelo OWNER_ID = negócio).
 * TYPE_ID: 1 = negócio criado, 2 = mudou de coluna, 3 = mudou de funil.
 * `de` = coluna anterior do mesmo negócio, quando a gente sabe (senão a linha do
 * tempo calcula pelo evento anterior — ver 0499).
 */
export function eventoDoHistorico(item, de = null) {
  const tipo = Number(item.TYPE_ID) === 1 ? 'criado' : 'etapa';
  return {
    tipo,
    quando: dataBitrix(item.CREATED_TIME) || new Date().toISOString(),
    origem: 'bitrix',
    bitrix_ref: `hist:${item.ID}`,
    quem_nome: null,
    texto: null,
    dados: {
      de: tipo === 'etapa' ? (de || null) : null,
      para: String(item.STAGE_ID || ''),
      funil: funilIdDe(item.CATEGORY_ID),
      ...(Number(item.TYPE_ID) === 3 ? { trocou_funil: true } : {}),
    },
    _deal: Number(item.OWNER_ID),
  };
}

/**
 * Lista do histórico (ordem de ID crescente) → eventos com `de` preenchido
 * dentro do próprio lote (a coluna anterior do mesmo negócio).
 */
export function eventosDoHistorico(itens) {
  const ultima = new Map();
  const out = [];
  for (const it of [...(itens || [])].sort((a, b) => Number(a.ID) - Number(b.ID))) {
    const dono = String(it.OWNER_ID);
    out.push(eventoDoHistorico(it, ultima.get(dono) || null));
    ultima.set(dono, String(it.STAGE_ID || ''));
  }
  return out;
}

/** Comentário da timeline do Bitrix → evento 'comentario'. */
export function eventoDoComentario(com, nomeDoAutor) {
  return {
    tipo: 'comentario',
    quando: dataBitrix(com.CREATED) || new Date().toISOString(),
    origem: 'bitrix',
    bitrix_ref: `com:${com.ID}`,
    quem_nome: nomeDoAutor || (com.AUTHOR_ID ? `Usuário Bitrix #${com.AUTHOR_ID}` : null),
    texto: textoBitrix(com.COMMENT || ''),
    dados: com.FILES && Object.keys(com.FILES).length ? { anexos: Object.keys(com.FILES).length } : {},
    _deal: Number(com.ENTITY_ID),
  };
}

// ── Campos do Bitrix (crm.deal.fields) → formato da tela de configuração ─────
const TIPOS = {
  string: 'texto', double: 'numero', integer: 'numero', money: 'dinheiro', date: 'data',
  datetime: 'data_hora', boolean: 'sim_nao', url: 'link', employee: 'usuario', enumeration: 'lista',
};
export function tipoDoCampoBitrix(f) {
  if (f?.type === 'enumeration') return f.isMultiple ? 'multipla' : 'lista';
  return TIPOS[f?.type] || 'texto';
}
export function camposBitrixParaTela(fields) {
  const out = [];
  for (const [chave, f] of Object.entries(fields || {})) {
    if (!chave.startsWith('UF_CRM_')) continue;
    out.push({
      chave,
      rotulo: textoBitrix(f.formLabel || f.listLabel || f.title || chave),
      tipo: tipoDoCampoBitrix(f),
      tipo_bitrix: f.type || null,
      multiplo: !!f.isMultiple,
      opcoes: Array.isArray(f.items) ? f.items.map((i) => ({ id: String(i.ID), rotulo: textoBitrix(i.VALUE) })) : [],
      somente_leitura: !!f.isReadOnly,
    });
  }
  return out.sort((a, b) => a.rotulo.localeCompare(b.rotulo, 'pt-BR'));
}

// ── Paginação "rápida" do Bitrix dentro de um batch ─────────────────────────
//
// Truque documentado do Bitrix pra exportar muito: `start=-1` (sem contar o
// total) + filtro `>ID` + `$result[cN][49][ID]` — cada comando do batch começa
// depois do ÚLTIMO ID do comando anterior. Uma chamada HTTP traz até 50×50 =
// 2.500 negócios (medido 07/12: 10 páginas completas em ~1 s).
//
// ⚠️ Quando uma página vem com MENOS de 50, a referência $result[..][49] não
// existe e o Bitrix manda o filtro VAZIO — o comando seguinte recomeça do ID 0.
// Por isso `paginasEmOrdem` para na primeira página incompleta e ignora o resto.

/** Monta os comandos encadeados. `base` = query do método sem o filtro de ID. */
export function comandosEncadeados(metodo, query, aPartirDoId, n, { lista = 'raiz' } = {}) {
  const cmd = {};
  const caminho = lista === 'items' ? '[items]' : '';
  for (let i = 0; i < n; i++) {
    const ref = i === 0 ? String(Number(aPartirDoId) || 0) : `$result[c${i - 1}]${caminho}[49][ID]`;
    cmd[`c${i}`] = `${metodo}?${query}&filter[>ID]=${ref}&order[ID]=ASC&start=-1`;
  }
  return cmd;
}

/**
 * Resultado do batch encadeado → itens em ordem, cortando no 1º pedaço
 * incompleto (ou que voltou pra trás). Devolve também se chegou ao fim.
 */
export function paginasEmOrdem(resultado, n, { lista = 'raiz', aPartirDoId = 0 } = {}) {
  const itens = [];
  let ultimo = Number(aPartirDoId) || 0;
  let fim = false;
  for (let i = 0; i < n; i++) {
    const bruto = resultado?.[`c${i}`];
    const pagina = lista === 'items' ? bruto?.items : bruto;
    if (!Array.isArray(pagina)) {
      // Página que falhou ANTES de qualquer página incompleta = erro de verdade
      // (não é o "fim da lista"). Na 1ª, estoura; depois, para sem dar como fim
      // — a próxima rodada continua do último ID bom.
      if (i === 0) throw new Error(`o Bitrix não devolveu a lista (${JSON.stringify(bruto ?? null).slice(0, 120)})`);
      fim = false;
      break;
    }
    let voltou = false;
    for (const it of pagina) {
      const id = Number(it.ID);
      if (!(id > ultimo)) { voltou = true; break; }
      itens.push(it);
      ultimo = id;
    }
    if (voltou || pagina.length < 50) { fim = !voltou; break; }
  }
  return { itens, ultimoId: ultimo, fim };
}

/** Querystring no formato do batch (filter[CLOSED]=N, select[]=*…). */
export function qs(obj, prefixo = '') {
  const partes = [];
  for (const [k, v] of Object.entries(obj || {})) {
    // A chave vai codificada: "filter[>=DATE_MODIFY]" cru quebraria no 1º "=".
    const kk = encodeURIComponent(k);
    const chave = prefixo ? `${prefixo}[${kk}]` : kk;
    if (Array.isArray(v)) for (const x of v) partes.push(`${chave}[]=${encodeURIComponent(x)}`);
    else if (v && typeof v === 'object') partes.push(qs(v, chave));
    else partes.push(`${chave}=${encodeURIComponent(v ?? '')}`);
  }
  return partes.filter(Boolean).join('&');
}

/**
 * Quem vê o funil: admin vê tudo; os outros pelo setor (mesma regra do kb_ve_funil).
 * Funil descontinuado (0503) some pra quem não é admin.
 */
export function veFunil(usuario, funil) {
  if (!usuario || !usuario.is_active) return false;
  if (usuario.role === 'admin') return true;
  if (funil?.descontinuado) return false;
  return temSetor(usuario, funil?.setores);
}

/**
 * Setores "efetivos" no Kanban (igual ao kb_meus_setores do banco, 0503): papel
 * 'marketing' conta SÓ como marketing — o QS sempre põe 'comercial' nesse papel,
 * mas o Bruno quer que o Marketing veja só o funil de Marketing.
 */
export function setoresEfetivos(usuario) {
  if (usuario?.role === 'marketing') return ['marketing'];
  return usuario?.setores || [];
}

/** Um setor efetivo da pessoa está na lista? */
function temSetor(usuario, lista) {
  const meus = new Set(setoresEfetivos(usuario));
  return (lista || []).some((s) => meus.has(s));
}

/**
 * Pode criar/renomear/recolorir/reordenar/apagar colunas do funil (0503):
 * admin, ou um setor da pessoa está em estrutura_setores. Mesma regra do
 * kb_pode_estruturar do banco. Funil descontinuado ou inativo: ninguém mexe.
 */
export function podeEstruturar(usuario, funil) {
  if (!usuario || !usuario.is_active || !funil) return false;
  if (funil.ativo === false || funil.descontinuado) return false;
  if (usuario.role === 'admin') return true;
  return temSetor(usuario, funil.estrutura_setores);
}

/**
 * Pode criar funil novo do grupo (ex.: 'expedicoes'): admin, ou estrutura
 * algum funil vivo do mesmo grupo. `funisDoGrupo` = linhas de kb_funis do grupo.
 */
export function podeCriarFunil(usuario, funisDoGrupo) {
  if (!usuario || !usuario.is_active) return false;
  if (usuario.role === 'admin') return true;
  return (funisDoGrupo || []).some((f) => f.ativo !== false && !f.descontinuado && temSetor(usuario, f.estrutura_setores));
}
