// api/_portal.js
// -----------------------------------------------------------------------------
// PORTAL DO VIAJANTE no QS (03/12/2026) — LÓGICA PURA.
// Porte do app antigo (sistema-expedicoes, f77fa36 + 8662dbd):
//   lib/acesso-senha.ts               → hash da senha, senha inicial, regra da nova senha
//   lib/expedamigo/first-access-token → token de 1º acesso (/amigo/acesso?t=…)
//   lib/inscricao/token.ts            → token portal → /inscricao?t=…
//   lib/portal-voos.ts                → ordem cronológica dos voos
//   app/amigo/actions.ts              → quem vê o quê no /amigo (extensão, grupo, voo próprio…)
//   app/lider/actions.ts              → montagem da Área do Líder (sem a prontidão, que o
//                                       navegador calcula com src/expedicoes/lib/prontidao/regras.ts)
//   lib/inscricao/core.ts             → agregar perfil, valores do form, essenciais, campos novos
//
// Nada aqui fala com rede ou banco: quem usa é api/portal.js. Testes em tests/portal/.
// REGRA: nada aqui loga CPF, senha, passaporte, telefone ou e-mail.
// -----------------------------------------------------------------------------
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

// ── CPF ─────────────────────────────────────────────────────────────────────
export const soDig = (v) => String(v ?? '').replace(/\D/g, '');
export const fmtCpf = (d) => String(d).replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');

/** CPF com dígito verificador (mesma regra do src/expedicoes/lib/cpf.ts). */
export function cpfValido(v) {
  const d = soDig(v);
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
  const calc = (n) => {
    let s = 0;
    for (let i = 0; i < n; i++) s += Number(d[i]) * (n + 1 - i);
    const r = (s * 10) % 11;
    return r === 10 ? 0 : r;
  };
  return calc(9) === Number(d[9]) && calc(10) === Number(d[10]);
}

// ── Senha (lib/acesso-senha.ts) ─────────────────────────────────────────────
const PEPPER = 'expedamigo:senha:v1';

/** sha256("expedamigo:senha:v1:<cpf>:<senha>") em hex — igual ao antigo (crypto.subtle). */
export function hashSenhaAcesso(cpf, senha) {
  return createHash('sha256').update(`${PEPPER}:${cpf}:${senha}`, 'utf8').digest('hex');
}

/**
 * Data de nascimento como senha (dd/mm/aaaa ou aaaa-mm-dd, só dígitos). O login do
 * portal NÃO usa mais isto (migration 0040 do antigo); fica para o portão do /inscricao.
 */
export function conferemSenhaInicial(senhaDigitada, nascimentoIso) {
  if (!nascimentoIso) return false;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(nascimentoIso));
  if (!m) return false;
  const [, y, mo, d] = m;
  const t = soDig(senhaDigitada);
  return t.length === 8 && (t === `${d}${mo}${y}` || t === `${y}${mo}${d}`);
}

export function senhaNovaValida(s) {
  const v = String(s ?? '').trim();
  if (v.length < 6) return 'A senha precisa ter pelo menos 6 caracteres.';
  if (v.length > 200) return 'Senha longa demais.';
  return null;
}

const iguais = (a, b) => {
  const x = Buffer.from(String(a ?? ''), 'utf8');
  const y = Buffer.from(String(b ?? ''), 'utf8');
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
};

/**
 * Confere CPF + senha contra a linha de acesso_senhas (mesma regra do antigo):
 *   hash salvo → compara o hash; senão senha provisória (legado) → força trocar;
 *   sem nada → acesso não liberado.
 * @param cred { senha_hash, senha_provisoria } | null
 */
export function conferirCredencial(cred, cpf, senha) {
  if (!String(senha ?? '').trim()) return { ok: false, erro: 'Informe sua senha.' };
  const hash = cred?.senha_hash || null;
  const prov = cred?.senha_provisoria || null;
  if (hash) return iguais(hashSenhaAcesso(cpf, senha), hash) ? { ok: true, precisaTrocar: false } : { ok: false, erro: 'Senha incorreta.' };
  if (prov) return iguais(senha, prov) ? { ok: true, precisaTrocar: true } : { ok: false, erro: 'Senha incorreta.' };
  return { ok: false, erro: 'Seu acesso ainda não foi liberado. Fale com a agência.' };
}

// ── Tokens assinados (HMAC-SHA256, base64url) ───────────────────────────────
function assinarB64(segredo, b64) {
  return createHmac('sha256', segredo).update(b64).digest('base64url');
}
function emitir(segredo, payload) {
  const b64 = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${b64}.${assinarB64(segredo, b64)}`;
}
function ler(segredo, token, agora) {
  const [b64, sig] = String(token ?? '').split('.');
  if (!b64 || !sig || !segredo) return null;
  if (!iguais(sig, assinarB64(segredo, b64))) return null;
  try {
    const p = JSON.parse(Buffer.from(b64, 'base64url').toString('utf8'));
    if (!p || typeof p.e !== 'number' || agora > p.e) return null;
    return p;
  } catch { return null; }
}

const DIA = 86_400_000;
export const TTL_ACESSO_MS = 30 * DIA;          // link de 1º acesso (igual ao antigo)
export const TTL_INSCRICAO_MS = 30 * 60_000;     // portal → inscrição (30 min, igual ao antigo)
export const TTL_UPLOAD_MS = 2 * 60 * 60_000;    // ticket do anexo da inscrição (2 h)

/** Token de 1º acesso: { p: passageiro_id, e } — mesmo formato do antigo e do api/expedicoes.js. */
export const assinarTokenAcesso = (segredo, passageiroId, agora = Date.now()) =>
  emitir(segredo, { p: passageiroId, e: agora + TTL_ACESSO_MS });
export function verificarTokenAcesso(segredo, token, agora = Date.now()) {
  const p = ler(segredo, token, agora);
  return p && typeof p.p === 'string' && p.p ? { passageiroId: p.p } : null;
}

/** Token portal → inscrição: { c: cpf, x: expedicao_id, e }. */
export const assinarTokenInscricao = (segredo, cpf, expedicaoId, agora = Date.now()) =>
  emitir(segredo, { c: soDig(cpf), x: expedicaoId, e: agora + TTL_INSCRICAO_MS });
export function verificarTokenInscricao(segredo, token, agora = Date.now()) {
  const p = ler(segredo, token, agora);
  return p && p.c && p.x ? { cpf: String(p.c), expedicaoId: String(p.x) } : null;
}

/** Ticket do anexo: o servidor escolheu o caminho; o envio só aceita caminho com ticket. */
export const assinarTicketUpload = (segredo, path, agora = Date.now()) =>
  emitir(segredo, { k: 'up', path, e: agora + TTL_UPLOAD_MS });
export function verificarTicketUpload(segredo, ticket, path, agora = Date.now()) {
  const p = ler(segredo, ticket, agora);
  return !!p && p.k === 'up' && p.path === path;
}

// ── Voos (lib/portal-voos.ts) ───────────────────────────────────────────────
export function parseDataVooMs(partida) {
  if (!partida) return null;
  const m = String(partida).match(/(\d{1,2})\/(\d{1,2})\/(\d{2,4})(?:\D+(\d{1,2}):(\d{2}))?/);
  if (!m) return null;
  const [, d, mo, y, h, mi] = m;
  const yy = y.length === 2 ? 2000 + Number(y) : Number(y);
  const ts = new Date(yy, Number(mo) - 1, Number(d), Number(h ?? 0), Number(mi ?? 0)).getTime();
  return Number.isNaN(ts) ? null : ts;
}
export function ordenarVoosCronologico(voos) {
  return [...voos].sort((a, b) => {
    const ta = parseDataVooMs(a.partida);
    const tb = parseDataVooMs(b.partida);
    if (ta != null && tb != null) return ta - tb || (a.ordem ?? 0) - (b.ordem ?? 0);
    if (ta != null) return -1;
    if (tb != null) return 1;
    return (a.ordem ?? 0) - (b.ordem ?? 0) || String(a.created_at ?? '').localeCompare(String(b.created_at ?? ''));
  });
}

// ── /amigo: quem vê o quê ───────────────────────────────────────────────────

/** Expedições que NÃO entram no "ver todas" dos masters (ação fechada). Igual ao antigo. */
export const EXPEDICOES_PRIVADAS_AMIGO = new Set(['JAPCOR-2026-09']);

/** Masters do portal e da Área do Líder — reserva, caso exp_acesso_masters não responda. */
export const MASTERS_RESERVA = Object.freeze({
  '20262027999': { nome: 'Administrador', portal: true, lider: true },
  '79746748220': { nome: 'Carolina Lage Taketomi', portal: true, lider: true },
  '40718963881': { nome: 'Antonio Carlos Feitosa Beserra dos Santos', portal: true, lider: true },
  '01997549344': { nome: 'Luis Antonio de Negreiros Caetano', portal: true, lider: true },
  '47146666816': { nome: 'Beatriz Rodrigues Galvão', portal: true, lider: true },
  '46323253844': { nome: 'Rafaellen Borges', portal: true, lider: false },
  '41765424895': { nome: 'John Italo Pereira da Silva', portal: true, lider: false },
  '37028025845': { nome: 'Talita Carvalho', portal: true, lider: false },
  '44186003882': { nome: 'Tainara Ferreira Vasconcelos', portal: true, lider: true },
  '49143201857': { nome: 'Laura de Assunção', portal: true, lider: false },
  '43446657835': { nome: 'Mariane Valentim Silveira', portal: true, lider: false },
});

/** Linhas da PRÓPRIA pessoa (CPF por dígitos; pendente de aprovação NÃO conta — trava anti-sequestro). */
export function linhasDaPessoa(pax, cpf) {
  return (pax || []).filter((p) => soDig(p.cpf) === cpf && !p.pendente_aprovacao);
}

const cancelada = (e) => !e || e.status === 'Cancelada';
const fimDa = (e) => String(e?.data_retorno ?? e?.data_embarque ?? '').slice(0, 10);

/**
 * Fase 1 do /amigo: quais expedições a pessoa vê e com qual linha dela.
 *  - passageiro: as liberadas (liberado_expedamigo), passado ou futuro, não canceladas;
 *  - master: + todas em andamento/futuras (corte pelo RETORNO), menos as privadas.
 * @returns [{ exp, row|null }]
 */
export function unidadesAmigo({ minhasRows, exps, ehMaster, hoje }) {
  const expById = new Map((exps || []).map((e) => [e.id, e]));
  const minhaRowPorExp = new Map();
  for (const r of minhasRows || []) {
    if (!r.expedicao_id || r.status_reserva === 'Cancelado') continue;
    const ex = minhaRowPorExp.get(r.expedicao_id);
    if (!ex || String(r.created_at) > String(ex.created_at)) minhaRowPorExp.set(r.expedicao_id, r);
  }
  const unidades = new Map();
  for (const [expId, row] of minhaRowPorExp) {
    if (row.liberado_expedamigo !== true) continue;
    const e = expById.get(expId);
    if (e && !cancelada(e)) unidades.set(expId, { exp: e, row });
  }
  if (ehMaster) {
    for (const e of exps || []) {
      if (cancelada(e) || fimDa(e) < hoje) continue;
      if (EXPEDICOES_PRIVADAS_AMIGO.has(e.codigo)) continue;
      if (!unidades.has(e.id)) unidades.set(e.id, { exp: e, row: minhaRowPorExp.get(e.id) ?? null });
    }
  }
  return [...unidades.values()];
}

/**
 * Filtros de visibilidade de UMA viagem para UMA linha (row null = master sem reserva).
 *  veSegmento: extensao_id → só quem contratou; apenas_sem_extensao → só quem NÃO estende.
 *  veGrupo:    voo de G1/G2 → só quem é do grupo.
 *  veVoo:      voo individual → só o dono; quem tem voo próprio não vê os de grupo;
 *              aéreo próprio (passageiros.aereo_proprio) não vê voo de grupo.
 */
export function regrasDeVisibilidade({ row, expedicaoId, voos, contratacoes }) {
  const minhasExtensoes = new Set(row ? (contratacoes || []).filter((c) => c.passageiro_id === row.id).map((c) => c.extensao_id) : []);
  const semExtensao = minhasExtensoes.size === 0;
  const veSegmento = (extId, apenasSemExt) => (extId != null ? minhasExtensoes.has(extId) : apenasSemExt ? semExtensao : true);
  const veGrupo = (grupoId) => grupoId == null || !row || row.grupo_id === grupoId;
  const temVoosProprios = !!row && (voos || []).some((v) => v.expedicao_id === expedicaoId && v.passageiro_id === row.id);
  const comprouAereoConosco = !row || !row.aereo_proprio;
  const veVoo = (v) => (v.passageiro_id != null
    ? !!row && v.passageiro_id === row.id
    : comprouAereoConosco && !temVoosProprios && veSegmento(v.extensao_id, v.apenas_sem_extensao) && veGrupo(v.grupo_id));
  return { minhasExtensoes, veSegmento, veGrupo, veVoo };
}

const porOrdem = (a, b) => (a.ordem ?? 0) - (b.ordem ?? 0) || String(a.created_at ?? '').localeCompare(String(b.created_at ?? ''));

/** Ids de arquivo que o /amigo precisa assinar (fotos, vouchers, ingressos…). */
export function idsArquivosAmigo({ expIds, exps, c, arquivosPax }) {
  const ids = new Set();
  const naExp = (x) => expIds.has(x.expedicao_id);
  for (const f of c.fotos || []) if (naExp(f)) ids.add(f.arquivo_id);
  for (const v of c.voos || []) if (v.arquivo_id && naExp(v) && v.passageiro_id) ids.add(v.arquivo_id);
  for (const p of c.passeios || []) if (p.arquivo_id && naExp(p)) ids.add(p.arquivo_id);
  for (const i of c.infos || []) {
    if (!naExp(i)) continue;
    if (i.arquivo_id) ids.add(i.arquivo_id);
    if (i.arquivo_id_2) ids.add(i.arquivo_id_2);
  }
  for (const e of exps || []) if (e.hospedagem_voucher_arquivo_id && expIds.has(e.id)) ids.add(e.hospedagem_voucher_arquivo_id);
  for (const x of c.extensoes || []) if (x.hospedagem_voucher_arquivo_id && naExp(x)) ids.add(x.hospedagem_voucher_arquivo_id);
  for (const p of c.opcionais || []) if (p.foto_arquivo_id && naExp(p)) ids.add(p.foto_arquivo_id);
  for (const a of arquivosPax || []) ids.add(a.id);
  ids.delete(null); ids.delete(undefined); ids.delete('');
  return ids;
}

const numerados = (urls, um, varios) => urls.map((url, i, all) => ({ nome: all.length > 1 ? `${varios} ${i + 1}` : um, url }));

/**
 * Fase 2 do /amigo: monta cada viagem (porte 1:1 do entrarExpedAmigo do antigo).
 * @param unidades  saída de unidadesAmigo
 * @param c         { links, quartos, alocacoes, roteiro, voos, passeios, infos, avisos, fotos, opcionais, compras, extensoes, contratacoes }
 * @param arquivosPax [{ id, nome, passageiro_id, descricao, categoria }] das linhas da pessoa
 * @param url       Map arquivo_id → URL assinada
 */
export function montarViagensAmigo({ unidades, c, arquivosPax, url, hoje }) {
  const quartoById = new Map((c.quartos || []).map((q) => [q.id, q]));
  const u = (id) => (id ? url.get(id) ?? null : null);
  const arqs = arquivosPax || [];
  const daCat = (cat, row) => arqs.filter((a) => a.categoria === cat && !!row && a.passageiro_id === row.id);
  const viagens = [];
  for (const { exp: e, row } of unidades) {
    const meusComprados = new Set(row ? (c.compras || []).filter((x) => x.passageiro_id === row.id).map((x) => x.passeio_opcional_id) : []);
    const { minhasExtensoes, veSegmento, veVoo } = regrasDeVisibilidade({ row, expedicaoId: e.id, voos: c.voos, contratacoes: c.contratacoes });

    const meusQuartos = row
      ? (c.alocacoes || []).filter((a) => a.passageiro_id === row.id)
        .map((a) => quartoById.get(a.quarto_id)).filter(Boolean)
        .map((q) => ({ numero: q.numero, tipo: q.tipo, hotel_cidade: q.hotel_cidade ?? null, check_in: q.check_in ?? null, check_out: q.check_out ?? null }))
        .sort((a, b) => (a.check_in ?? '9999').localeCompare(b.check_in ?? '9999'))
      : [];

    const bilhetes = daCat('Bilhetes', row);
    const ehMp = (a) => String(a.descricao ?? '').startsWith('Ingresso Machu Picchu');
    const ehTrem = (a) => String(a.descricao ?? '').startsWith('Ingresso Trem Machu Picchu');

    viagens.push({
      id: e.id,
      nome: e.nome,
      destino: e.destino,
      data_embarque: e.data_embarque,
      data_retorno: e.data_retorno,
      tipo: e.tipo === 'pacote' ? 'pacote' : 'expedicao',
      status: e.status,
      voo: {
        voo_interno_necessario: row?.voo_nacional_necessario ?? false,
        companhia: row?.companhia_aerea ?? null,
        localizador: row?.localizador ?? null,
      },
      links: (c.links || []).filter((l) => l.expedicao_id === e.id).sort(porOrdem).map((l) => ({ label: l.label, url: l.url })),
      quartos: meusQuartos,
      hospedagem_voucher_url: u(e.hospedagem_voucher_arquivo_id),
      roteiro: (c.roteiro || [])
        .filter((r) => r.expedicao_id === e.id && veSegmento(r.extensao_id, r.apenas_sem_extensao))
        .sort((a, b) => String(a.data ?? '9999-12-31').localeCompare(String(b.data ?? '9999-12-31')) || (a.dia ?? 0) - (b.dia ?? 0) || (a.ordem ?? 0) - (b.ordem ?? 0))
        .map((r) => ({
          id: r.id, dia: r.dia, data: r.data ?? null, titulo: r.titulo, descricao: r.descricao ?? null,
          cidade: r.cidade ?? null, refeicoes: r.refeicoes ?? null, hospedagem: r.hospedagem ?? null,
          fotos: (c.fotos || []).filter((f) => f.roteiro_dia_id === r.id).sort(porOrdem)
            .map((f) => ({ url: u(f.arquivo_id) ?? '', legenda: f.legenda ?? null })).filter((x) => x.url),
          passeios_opcionais: (c.opcionais || []).filter((p) => p.roteiro_dia_id === r.id).sort(porOrdem).map((p) => ({
            titulo: p.titulo ?? null, descricao: p.descricao ?? null, foto_url: u(p.foto_arquivo_id),
            whatsapp_url: p.whatsapp_url ?? null, tipo: p.tipo ?? 'opcional', comprou: meusComprados.has(p.id),
          })),
        })),
      voos_grupo: ordenarVoosCronologico((c.voos || []).filter((v) => v.expedicao_id === e.id && veVoo(v))).map((v) => ({
        trecho: v.trecho, companhia: v.companhia ?? null, numero_voo: v.numero_voo ?? null,
        origem: v.origem ?? null, destino: v.destino ?? null, partida: v.partida ?? null, chegada: v.chegada ?? null,
        localizador: v.localizador ?? null, observacoes: v.observacoes ?? null,
        // Voucher de voo de GRUPO não aparece (tem valores do grupo); só o do voo individual.
        voucher_url: v.passageiro_id && v.arquivo_id ? u(v.arquivo_id) : null,
      })),
      passeios: (c.passeios || []).filter((p) => p.expedicao_id === e.id).sort(porOrdem).map((p) => ({
        nome: p.nome, data: p.data ?? null, horario: p.horario ?? null, local: p.local ?? null,
        incluso: p.incluso ?? true, observacoes: p.observacoes ?? null, voucher_url: u(p.arquivo_id),
      })),
      info: (c.infos || []).filter((i) => i.expedicao_id === e.id).sort(porOrdem).map((i) => ({
        titulo: i.titulo, conteudo: i.conteudo ?? '',
        pdfs: [{ id: i.arquivo_id, label: i.arquivo_label }, { id: i.arquivo_id_2, label: i.arquivo_label_2 }]
          .map((a) => (a.id ? { url: u(a.id) ?? '', label: String(a.label ?? '').trim() || 'Baixar PDF' } : null))
          .filter((x) => x && x.url),
      })),
      avisos: (c.avisos || []).filter((a) => a.expedicao_id === e.id).sort(porOrdem).map((a) => ({ tipo: a.tipo, titulo: a.titulo, conteudo: a.conteudo ?? '' })),
      ingressos_mp: numerados(bilhetes.filter(ehMp).map((a) => u(a.id)).filter(Boolean), 'Ingresso Machu Picchu', 'Ingresso Machu Picchu'),
      ingressos_trem: numerados(bilhetes.filter(ehTrem).map((a) => u(a.id)).filter(Boolean), 'Ingresso Trem Machu Picchu', 'Ingresso Trem Machu Picchu'),
      ingressos_gerais: bilhetes.filter((a) => !ehMp(a) && !ehTrem(a))
        .map((a) => ({ nome: String(a.descricao ?? '').trim() || a.nome, url: u(a.id) ?? '' })).filter((x) => x.url),
      seguros: numerados(daCat('Seguros', row).map((a) => u(a.id)).filter(Boolean), 'Seu seguro viagem', 'Seguro viagem'),
      vouchers_voo: daCat('Vouchers', row).map((a) => ({ nome: String(a.descricao ?? '').trim() || a.nome, url: u(a.id) ?? '' })).filter((x) => x.url),
      cartoes_embarque: numerados(daCat('Cartão de embarque', row).map((a) => u(a.id)).filter(Boolean), 'Seu cartão de embarque', 'Cartão de embarque'),
      extensoes_contratadas: (c.extensoes || []).filter((x) => x.expedicao_id === e.id && minhasExtensoes.has(x.id)).sort(porOrdem)
        .map((x) => ({ nome: x.nome, descricao: x.descricao ?? null, hospedagem_voucher_url: u(x.hospedagem_voucher_arquivo_id) })),
      // Sem perfil_viajante = não fez o formulário de inscrição desta viagem (master sem reserva não vê o aviso).
      inscricao_incompleta: !!row && !(row.perfil_viajante && (typeof row.perfil_viajante !== 'object' || Object.keys(row.perfil_viajante).length > 0)),
    });
  }
  // Em andamento e futuras primeiro (embarque asc); encerradas (dia seguinte ao retorno) no fim, retorno desc.
  viagens.sort((a, b) => {
    const fa = fimDa(a); const fb = fimDa(b);
    const ea = fa < hoje ? 1 : 0; const eb = fb < hoje ? 1 : 0;
    if (ea !== eb) return ea - eb;
    if (ea) return fb.localeCompare(fa);
    return String(a.data_embarque ?? '').localeCompare(String(b.data_embarque ?? ''));
  });
  return viagens;
}

export const EVENTOS_AMIGO = new Set(['login', 'download_pdf', 'viagem_aberta', 'download_voucher', 'primeiro_acesso', 'formulario_preenchido']);

// ── /lider ──────────────────────────────────────────────────────────────────

/** Documento da expedição marcado pra Área do Líder (src/expedicoes/lib/constants.ts). */
export const MARCADOR_DOC_LIDER = 'Documento do líder';

/** Expedições que a pessoa vê na Área do Líder: master → todas (grupo); líder → as que participa. */
export function expedicoesDoLider({ minhasRows, exps, ehMaster }) {
  const grupo = (exps || []).filter((e) => (e.tipo ?? 'expedicao') === 'expedicao');
  if (ehMaster) return grupo.map((e) => e.id);
  if (!(minhasRows || []).some((p) => p.tipo === 'Líder')) return [];
  const ids = new Set((minhasRows || []).map((p) => p.expedicao_id).filter(Boolean));
  return grupo.filter((e) => ids.has(e.id)).map((e) => e.id);
}

const arqLider = (a) => ({ id: a.id, nome: a.nome, mime: a.mime ?? null, categoria: a.categoria, tamanho: a.tamanho_bytes ?? null });

/**
 * Monta a Área do Líder (porte do buscarDadosLider). A PRONTIDÃO não sai daqui: cada
 * passageiro leva os campos + requisitos + arquivos e o navegador roda regras.ts.
 */
export function montarLider({ expIds, exps, pax, reqs, arqs, grupos, quartos, alocacoes, roteiroLider, fotoUrl, hoje }) {
  const expById = new Map((exps || []).map((e) => [e.id, e]));
  const grupoNome = new Map((grupos || []).map((g) => [g.id, g.nome]));
  const comG1 = new Set((grupos || []).filter((g) => g.nome === 'G1').map((g) => g.expedicao_id));
  const usaGrupos = new Set((grupos || []).filter((g) => g.nome === 'G2' && comG1.has(g.expedicao_id)).map((g) => g.expedicao_id));
  const grupoDoPax = (p, e) => {
    if (!usaGrupos.has(e.id)) return null;
    const n = p.grupo_id ? grupoNome.get(p.grupo_id) : null;
    return n === 'G1' || n === 'G2' ? n : null;
  };

  const quartoById = new Map((quartos || []).map((q) => [q.id, q]));
  const nomePorPax = new Map((pax || []).map((p) => [p.id, p.nome_completo]));
  const paxPorQuarto = new Map();
  const quartosDoPax = new Map();
  for (const a of alocacoes || []) {
    if (!paxPorQuarto.has(a.quarto_id)) paxPorQuarto.set(a.quarto_id, []);
    paxPorQuarto.get(a.quarto_id).push(a.passageiro_id);
    if (!quartosDoPax.has(a.passageiro_id)) quartosDoPax.set(a.passageiro_id, []);
    quartosDoPax.get(a.passageiro_id).push(a.quarto_id);
  }

  const reqsPorPax = new Map();
  for (const r of reqs || []) {
    if (!reqsPorPax.has(r.passageiro_id)) reqsPorPax.set(r.passageiro_id, []);
    reqsPorPax.get(r.passageiro_id).push({
      id: r.id, tipo: r.tipo, descricao: r.descricao ?? null, status: r.status, obrigatoriedade: r.obrigatoriedade,
      bloqueia_embarque: r.bloqueia_embarque, validade: r.validade ?? null, arquivo_id: r.arquivo_id ?? null,
    });
  }
  const arqById = new Map();
  const arqsPorPax = new Map();
  const docsPorExp = new Map();
  const docById = new Map();
  for (const a of arqs || []) {
    arqById.set(a.id, arqLider(a));
    if (a.passageiro_id) {
      if (!arqsPorPax.has(a.passageiro_id)) arqsPorPax.set(a.passageiro_id, []);
      arqsPorPax.get(a.passageiro_id).push({ ...arqLider(a), descricao: a.descricao ?? null });
    } else if (a.expedicao_id && String(a.descricao ?? '') === MARCADOR_DOC_LIDER) {
      if (!docsPorExp.has(a.expedicao_id)) docsPorExp.set(a.expedicao_id, []);
      docsPorExp.get(a.expedicao_id).push(arqLider(a));
      docById.set(a.id, arqLider(a));
    }
  }
  const rlPorExp = new Map();
  for (const d of roteiroLider || []) {
    if (!rlPorExp.has(d.expedicao_id)) rlPorExp.set(d.expedicao_id, []);
    rlPorExp.get(d.expedicao_id).push(d);
  }
  const ordenaDias = (a, b) => (a.ordem ?? 0) - (b.ordem ?? 0) || (a.dia ?? 0) - (b.dia ?? 0);
  const comVouchers = (d) => ({ ...d, vouchers: (d.arquivo_ids || []).map((id) => docById.get(id)).filter(Boolean) });

  const expedicoes = [];
  for (const eid of expIds) {
    const e = expById.get(eid);
    if (!e) continue;
    const irmas = e.viagem_grupo ? exps.filter((x) => x.viagem_grupo && x.viagem_grupo === e.viagem_grupo) : [e];
    const passageiros = (pax || []).filter((p) => p.expedicao_id === eid && p.status_reserva !== 'Cancelado').map((p) => {
      const qids = quartosDoPax.get(p.id) || [];
      const meusReqs = reqsPorPax.get(p.id) || [];
      // Arquivos citados por id que podem estar fichados em OUTRA linha da pessoa.
      const refs = [p.passaporte_arquivo_id, ...meusReqs.map((r) => r.arquivo_id)].filter(Boolean)
        .map((id) => arqById.get(id)).filter(Boolean);
      return {
        id: p.id, nome_completo: p.nome_completo, tipo: p.tipo, status_reserva: p.status_reserva,
        cpf: p.cpf ?? null, passaporte: p.passaporte ?? null, validade_passaporte: p.validade_passaporte ?? null,
        passaporte_arquivo_id: p.passaporte_arquivo_id ?? null, contrato_assinado: p.contrato_assinado ?? null,
        data_nascimento: p.data_nascimento ?? null, email: p.email ?? null, telefone: p.telefone ?? null,
        endereco_cidade: p.endereco_cidade ?? null,
        contato_emergencia_nome: p.contato_emergencia_nome ?? null, contato_emergencia_fone: p.contato_emergencia_fone ?? null,
        restricoes_alimentares: p.restricoes_alimentares ?? null, condicoes_medicas: p.condicoes_medicas ?? null,
        saude: p.saude ?? null,
        foto_url: p.foto_arquivo_id ? fotoUrl.get(p.foto_arquivo_id) ?? null : null,
        grupo: grupoDoPax(p, e),
        quartos_alocados: qids.map((q) => quartoById.get(q)).filter(Boolean)
          .sort((a, b) => String(a.check_in ?? '').localeCompare(String(b.check_in ?? '')))
          .map((q) => ({ hotel: q.hotel_cidade ?? null, numero: q.numero, tipo: q.tipo })),
        companheiros_quarto: [...new Set(qids.flatMap((q) => (paxPorQuarto.get(q) || []).filter((id) => id !== p.id)))]
          .map((id) => nomePorPax.get(id)).filter(Boolean),
        acompanhante_nome: p.acompanhante_nome ?? null,
        requisitos: meusReqs,
        arquivos: arqsPorPax.get(p.id) || [],
        arquivos_ref: refs,
      };
    }).sort((a, b) => (a.tipo === 'Líder' ? 0 : 1) - (b.tipo === 'Líder' ? 0 : 1) || String(a.nome_completo).localeCompare(String(b.nome_completo), 'pt-BR'));

    expedicoes.push({
      id: e.id, codigo: e.codigo, nome: e.nome, destino: e.destino,
      data_embarque: e.data_embarque, data_retorno: e.data_retorno, status: e.status,
      grupo_rotulo: e.grupo_rotulo ?? null, viagem_grupo: e.viagem_grupo ?? null,
      roteiro: (rlPorExp.get(eid) || []).slice().sort(ordenaDias).map(comVouchers),
      grupos: irmas.map((x) => ({ rotulo: x.grupo_rotulo ?? null, dias: (rlPorExp.get(x.id) || []).slice().sort(ordenaDias).map(comVouchers) }))
        .filter((g) => g.dias.length > 0)
        .sort((a, b) => String(a.rotulo ?? '').localeCompare(String(b.rotulo ?? ''))),
      documentos: docsPorExp.get(eid) || [],
      passageiros,
    });
  }
  // Próximas (hoje/futuras) primeiro, da mais perto; passadas no fim, da mais recente.
  expedicoes.sort((a, b) => {
    const da = String(a.data_embarque ?? '').slice(0, 10);
    const db = String(b.data_embarque ?? '').slice(0, 10);
    const fa = da !== '' && da >= hoje;
    const fb = db !== '' && db >= hoje;
    if (fa !== fb) return fa ? -1 : 1;
    return fa ? da.localeCompare(db) : db.localeCompare(da);
  });
  return expedicoes;
}

// ── /inscricao (lib/inscricao/core.ts) ──────────────────────────────────────
export const temValor = (v) => v !== null && v !== undefined && String(v).trim() !== '';
const temSaude = (v) => !!v && typeof v === 'object' && Object.keys(v).length > 0;
const str = (v) => (v != null && String(v).trim() ? String(v).trim() : null);

export const CAMPOS_PESSOAIS_CARRY = [
  'nome_completo', 'data_nascimento', 'email', 'telefone',
  'passaporte', 'validade_passaporte', 'passaporte_arquivo_id',
  'endereco_cep', 'endereco_rua', 'endereco_numero', 'endereco_complemento',
  'endereco_bairro', 'endereco_cidade', 'endereco_estado',
  'contato_emergencia_nome', 'contato_emergencia_fone', 'contato_emergencia_vinculo',
  'restricoes_alimentares', 'condicoes_medicas', 'saude',
  'ja_viajou_internacional', 'paises_visitados',
];
const CAMPOS_PERFIL_CARRY = ['profissao', 'descricao_grupo', 'instagram', 'camiseta', 'musica'];
export const CAMPOS_CHECAR = [
  'nome_completo', 'data_nascimento', 'email', 'telefone',
  'endereco_cep', 'endereco_rua', 'endereco_numero', 'endereco_cidade', 'endereco_estado',
  'passaporte', 'validade_passaporte',
  'contato_emergencia_nome', 'contato_emergencia_fone', 'contato_emergencia_vinculo',
];

/** Perfil pessoal consolidado (valor mais recente não-vazio) entre as linhas da pessoa. */
export function agregarPerfil(linhas) {
  if (!linhas?.length) return null;
  const ord = [...linhas].sort((a, b) => String(a.created_at ?? '').localeCompare(String(b.created_at ?? '')));
  const perfil = {};
  for (const campo of CAMPOS_PESSOAIS_CARRY) {
    for (const r of ord) {
      const v = r[campo];
      if (campo === 'saude' ? temSaude(v) : temValor(v)) perfil[campo] = v;
    }
  }
  const pv = {};
  for (const campo of CAMPOS_PERFIL_CARRY) {
    for (const r of ord) {
      const p = r.perfil_viajante && typeof r.perfil_viajante === 'object' ? r.perfil_viajante : {};
      if (temValor(p[campo])) pv[campo] = p[campo];
    }
  }
  if (Object.keys(pv).length) perfil.perfil_viajante = pv;
  return perfil;
}

/** Valores pra pré-preencher o form. "O que te anima", "significado" e acompanhante voltam em branco. */
export function montarValores(base, existente, perfilCarry) {
  const s = (v) => (v == null ? '' : String(v));
  const b = base || {};
  const ex = existente || {};
  const pv = b.perfil_viajante && typeof b.perfil_viajante === 'object' ? b.perfil_viajante : {};
  const cv = perfilCarry || pv;
  const carry = (k) => s(cv[k] ?? pv[k]);
  return {
    nome_completo: s(b.nome_completo), email: s(b.email), telefone: s(b.telefone),
    passaporte: s(b.passaporte), validade_passaporte: s(b.validade_passaporte).slice(0, 10),
    endereco_cep: s(b.endereco_cep), endereco_rua: s(b.endereco_rua), endereco_numero: s(b.endereco_numero),
    endereco_complemento: s(b.endereco_complemento), endereco_bairro: s(b.endereco_bairro),
    endereco_cidade: s(b.endereco_cidade), endereco_estado: s(b.endereco_estado),
    contato_emergencia_nome: s(b.contato_emergencia_nome), contato_emergencia_fone: s(b.contato_emergencia_fone),
    contato_emergencia_vinculo: s(b.contato_emergencia_vinculo),
    paises_visitados: s(b.paises_visitados),
    ja_viajou_internacional: typeof b.ja_viajou_internacional === 'boolean' ? b.ja_viajou_internacional : null,
    pref_marcar_assento: typeof ex.pref_marcar_assento === 'boolean' ? ex.pref_marcar_assento : null,
    pref_upgrade_classe: ex.pref_upgrade_classe ? String(ex.pref_upgrade_classe) : null,
    acompanhante_nome: '', acompanhante_divide_quarto: null, acompanhante_vinculo: '', acompanhante_dividir_com: '',
    saude: b.saude && typeof b.saude === 'object' ? b.saude : {},
    profissao: carry('profissao'), instagram: carry('instagram'), camiseta: carry('camiseta'), musica: carry('musica'),
    descricao_grupo: carry('descricao_grupo'), anima_expedicao: '', significado: '',
  };
}

const ESSENCIAIS = [
  { campo: 'nome_completo', label: 'nome' },
  { campo: 'email', label: 'e-mail', email: true },
  { campo: 'telefone', label: 'telefone' },
  { campo: 'endereco_cep', label: 'CEP' },
  { campo: 'endereco_rua', label: 'logradouro' },
  { campo: 'endereco_numero', label: 'número' },
  { campo: 'endereco_cidade', label: 'cidade' },
  { campo: 'endereco_estado', label: 'estado' },
  { campo: 'contato_emergencia_nome', label: 'contato de emergência (nome)' },
  { campo: 'contato_emergencia_fone', label: 'contato de emergência (telefone)' },
  { campo: 'contato_emergencia_vinculo', label: 'contato de emergência (vínculo)' },
];
export function essenciaisFaltando(rec) {
  const out = [];
  for (const c of ESSENCIAIS) {
    const v = rec?.[c.campo];
    if (v == null || String(v).trim() === '') out.push(c.label);
    else if (c.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v).trim())) out.push('e-mail válido');
  }
  return out;
}

const TEXTO = ['nome_completo', 'email', 'telefone', 'passaporte', 'validade_passaporte',
  'endereco_cep', 'endereco_rua', 'endereco_numero', 'endereco_complemento', 'endereco_bairro', 'endereco_cidade', 'endereco_estado',
  'contato_emergencia_nome', 'contato_emergencia_fone', 'contato_emergencia_vinculo', 'paises_visitados',
  'acompanhante_nome', 'acompanhante_vinculo', 'acompanhante_dividir_com',
  'profissao', 'instagram', 'camiseta', 'musica', 'descricao_grupo', 'anima_expedicao', 'significado'];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const ehUuid = (v) => UUID_RE.test(String(v ?? ''));
const DATA_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Valida e normaliza o corpo do formulário (o "dadosSchema" do antigo, sem zod).
 * @returns { ok:true, d } | { ok:false, erro }
 */
export function validarDadosInscricao(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  if (!ehUuid(r.expedicao_id)) return { ok: false, erro: 'Selecione a expedição desejada.' };
  const cpf = soDig(r.cpf);
  if (cpf.length !== 11) return { ok: false, erro: 'CPF inválido.' };
  const nasc = String(r.data_nascimento ?? '').slice(0, 10);
  if (!DATA_RE.test(nasc)) return { ok: false, erro: 'Informe sua data de nascimento.' };
  const d = { expedicao_id: String(r.expedicao_id), cpf, data_nascimento: nasc };
  for (const k of TEXTO) d[k] = String(r[k] ?? '').trim().slice(0, 2000);
  const bool = (v) => (v === true || v === false ? v : null);
  d.possui_passaporte = bool(r.possui_passaporte);
  d.pref_marcar_assento = bool(r.pref_marcar_assento);
  d.ja_viajou_internacional = bool(r.ja_viajou_internacional);
  d.pref_upgrade_classe = r.pref_upgrade_classe == null ? null : String(r.pref_upgrade_classe).slice(0, 100);
  d.acompanhante_divide_quarto = r.acompanhante_divide_quarto == null ? null : String(r.acompanhante_divide_quarto).slice(0, 100);
  d.confirmou_veracidade = r.confirmou_veracidade === true;
  const saude = {};
  if (r.saude && typeof r.saude === 'object' && !Array.isArray(r.saude)) {
    for (const [k, v] of Object.entries(r.saude).slice(0, 60)) {
      if (/^[a-z0-9_]{1,60}$/.test(k) && v != null) saude[k] = String(v).slice(0, 2000);
    }
  }
  d.saude = saude;
  if (d.validade_passaporte && !DATA_RE.test(d.validade_passaporte)) d.validade_passaporte = '';
  return { ok: true, d };
}

/** Campos do passageiro a partir do form (pra linha nova). */
export function novosCampos(d, cpf) {
  return {
    nome_completo: d.nome_completo, cpf, data_nascimento: d.data_nascimento,
    email: str(d.email), telefone: str(d.telefone),
    passaporte: str(d.passaporte), validade_passaporte: str(d.validade_passaporte),
    contato_emergencia_nome: str(d.contato_emergencia_nome),
    contato_emergencia_fone: str(d.contato_emergencia_fone),
    contato_emergencia_vinculo: str(d.contato_emergencia_vinculo),
    endereco_cep: str(d.endereco_cep), endereco_rua: str(d.endereco_rua), endereco_numero: str(d.endereco_numero),
    endereco_complemento: str(d.endereco_complemento), endereco_bairro: str(d.endereco_bairro),
    endereco_cidade: str(d.endereco_cidade), endereco_estado: str(d.endereco_estado),
    pref_marcar_assento: d.pref_marcar_assento, pref_upgrade_classe: str(d.pref_upgrade_classe ?? ''),
    ja_viajou_internacional: d.ja_viajou_internacional, paises_visitados: str(d.paises_visitados),
    acompanhante_nome: str(d.acompanhante_nome), acompanhante_divide_quarto: str(d.acompanhante_divide_quarto ?? ''),
    acompanhante_vinculo: str(d.acompanhante_vinculo), acompanhante_dividir_com: str(d.acompanhante_dividir_com),
    saude: d.saude ?? {},
    perfil_viajante: {
      profissao: str(d.profissao), instagram: str(d.instagram), camiseta: str(d.camiseta), musica: str(d.musica),
      descricao_grupo: str(d.descricao_grupo), anima_expedicao: str(d.anima_expedicao), significado: str(d.significado),
      confirmou_veracidade: d.confirmou_veracidade,
    },
    tipo: 'Pagante', inscricao_origem: 'Formulário público',
  };
}

/**
 * "Cinto de segurança" do envio: patch SÓ-PREENCHE-VAZIO numa linha existente da pessoa
 * (saúde mescla com a atual vencendo; perfil_viajante só na linha da expedição inscrita).
 */
export function patchPerfilVazios(linha, d, cpf, passaporteArqId, fotoArqId) {
  const campos = novosCampos(d, cpf);
  const pessoal = {};
  for (const k of CAMPOS_PESSOAIS_CARRY) if (k in campos) pessoal[k] = campos[k];
  if (passaporteArqId) pessoal.passaporte_arquivo_id = passaporteArqId;
  if (fotoArqId) pessoal.foto_arquivo_id = fotoArqId;
  const vazio = (v) => v == null || v === '' || (typeof v === 'object' && Object.keys(v).length === 0);
  const temPerfil = Object.values(campos.perfil_viajante).some((x) => temValor(x));
  const patch = {};
  for (const [k, v] of Object.entries(pessoal)) {
    if (k === 'saude') {
      if (temSaude(v)) patch.saude = { ...v, ...(linha.saude && typeof linha.saude === 'object' ? linha.saude : {}) };
      continue;
    }
    if (vazio(linha[k]) && temValor(v)) patch[k] = v;
  }
  if (linha.expedicao_id === d.expedicao_id && vazio(linha.perfil_viajante) && temPerfil) patch.perfil_viajante = campos.perfil_viajante;
  return patch;
}

// ── Anexos da inscrição ─────────────────────────────────────────────────────
export const UPLOAD_MAX_BYTES = 15 * 1024 * 1024;
const MIMES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic', 'image/heif': 'heif', 'application/pdf': 'pdf' };
export const TIPOS_ANEXO = Object.freeze({
  passaporte: { categoria: 'Documentos pessoais', descricao: 'Passaporte — prontidão', pdf: true },
  foto: { categoria: 'Outros', descricao: 'Foto do viajante', pdf: false },
  certificado: { categoria: 'Documentos pessoais', descricao: 'Certificado Internacional de Vacinação — Febre Amarela', pdf: true },
});

export function nomeSeguro(s) {
  return String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'arquivo';
}

/** Valida o pedido de anexo → { ok, tipo, mime, ext, nome, tamanho } | { ok:false, erro }. */
export function validarAnexo({ tipo, mime, tamanho, nome }) {
  const t = TIPOS_ANEXO[tipo];
  if (!t) return { ok: false, erro: 'Tipo de anexo inválido.' };
  const m = String(mime ?? '').toLowerCase().split(';')[0].trim();
  const ext = MIMES[m];
  if (!ext || (m === 'application/pdf' && !t.pdf)) return { ok: false, erro: t.pdf ? 'Envie como imagem (JPG/PNG) ou PDF.' : 'Envie uma imagem (JPG/PNG).' };
  const n = Number(tamanho);
  if (!Number.isFinite(n) || n <= 0) return { ok: false, erro: 'Arquivo vazio.' };
  if (n > UPLOAD_MAX_BYTES) return { ok: false, erro: 'Arquivo maior que 15 MB.' };
  return { ok: true, tipo, mime: m, ext, nome: nomeSeguro(nome), tamanho: n };
}

/** Caminho no bucket (o MESMO formato do antigo: <exp>/inscricoes/<uuid>/<categoria>/<uuid>-<nome>). */
export function caminhoAnexo(expedicaoId, tipo, nome, uuidA, uuidB) {
  return `${expedicaoId}/inscricoes/${uuidA}/${nomeSeguro(TIPOS_ANEXO[tipo].categoria)}/${uuidB}-${nomeSeguro(nome)}`;
}

/** Rótulo do portal: CPF que está no master (portal/lider) e a ação certa. */
export function ehMasterDe(masters, cpf, area) {
  const m = masters?.[cpf];
  return !!m && m[area] !== false;
}
