// Kanban igual ao Bitrix (07/12): a sincronização Bitrix → QS (api/_kanbanSync.js)
// rodando inteira contra um Bitrix de mentira que entende batch encadeado
// ($result[cN][49][ID]) e um Supabase em memória.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ligarFetch, type Banco } from "./_fake.ts";
import { rodarSync } from "../../api/_kanbanSync.js";

type P = Record<string, any>;

/** "filter[>ID]=5&select[]=*" → { filter: { ">ID": "5" }, select: ["*"] } */
function lerQuery(q: string, resultados: P): P {
  const out: P = {};
  for (const par of q.split("&").filter(Boolean)) {
    const i = par.indexOf("=");
    const chave = decodeURIComponent(par.slice(0, i));
    let valor: any = decodeURIComponent(par.slice(i + 1));
    const ref = /^\$result\[(\w+)\](\[items\])?\[(\d+)\]\[ID\]$/.exec(valor);
    if (ref) {
      const r = resultados[ref[1]];
      const lista = ref[2] ? r?.items : r;
      valor = lista?.[Number(ref[3])]?.ID ?? "";
    }
    const partes = chave.replace(/\]/g, "").split("[");
    let alvo = out;
    for (let k = 0; k < partes.length - 1; k++) {
      const p = partes[k];
      const prox = partes[k + 1];
      alvo[p] ??= prox === "" ? [] : {};
      alvo = alvo[p];
    }
    const ultima = partes[partes.length - 1];
    if (ultima === "") (alvo as unknown as any[]).push(valor); else alvo[ultima] = valor;
  }
  return out;
}

function mundo() {
  const agoraBx = "2026-12-07T10:00:00+03:00";
  const deals: P[] = Array.from({ length: 120 }, (_, i) => {
    const id = i + 1;
    const fechado = id % 3 === 0;
    return {
      ID: String(id), TITLE: `Negócio ${id}`, CATEGORY_ID: id % 2 ? "25" : "41",
      STAGE_ID: id % 2 ? (fechado ? "C25:LOSE" : "C25:NEW") : (fechado ? "C41:WON" : "C41:NEW"),
      OPPORTUNITY: "100.00", CURRENCY_ID: "BRL", CLOSED: fechado ? "Y" : "N", CONTACT_ID: String(1000 + id),
      ASSIGNED_BY_ID: "26499", SOURCE_ID: "WEB", DATE_CREATE: agoraBx, DATE_MODIFY: "2026-12-01T10:00:00+03:00", MOVED_TIME: agoraBx,
      UF_CRM_DESTINO: id === 1 ? "Japão" : null,
    };
  });
  const historico: P[] = deals.map((d, i) => ({ ID: (i + 1) * 2, TYPE_ID: 1, OWNER_ID: Number(d.ID), CREATED_TIME: agoraBx, CATEGORY_ID: Number(d.CATEGORY_ID), STAGE_ID: d.STAGE_ID }));
  historico.push({ ID: 999, TYPE_ID: 1, OWNER_ID: 5000, CREATED_TIME: "2025-01-01T00:00:00+03:00", CATEGORY_ID: 25, STAGE_ID: "C25:NEW" }); // negócio apagado
  const comentarios: P[] = [
    { ID: "1", ENTITY_ID: 1, ENTITY_TYPE: "deal", CREATED: agoraBx, COMMENT: ":e29c85: pago", AUTHOR_ID: "26499" },
    { ID: "2", ENTITY_ID: 3, ENTITY_TYPE: "deal", CREATED: agoraBx, COMMENT: "fechado", AUTHOR_ID: "1" },
  ];
  const status: Record<string, P[]> = {
    DEAL_STAGE: [{ STATUS_ID: "NEW", NAME: "Leads", SORT: "10", COLOR: "#aabbcc", CATEGORY_ID: "0" }],
    DEAL_STAGE_25: [
      { STATUS_ID: "C25:NEW", NAME: "Novo", SORT: "10", COLOR: "#55d0e0", SEMANTICS: null, CATEGORY_ID: "25" },
      { STATUS_ID: "C25:LOSE", NAME: "Perdido", SORT: "90", COLOR: "#ff5752", SEMANTICS: "F", CATEGORY_ID: "25" },
    ],
    DEAL_STAGE_41: [
      { STATUS_ID: "C41:NEW", NAME: "Ops", SORT: "10", COLOR: "#00c4fb", SEMANTICS: null, CATEGORY_ID: "41" },
      { STATUS_ID: "C41:WON", NAME: "Concluído", SORT: "90", COLOR: "#7bd500", SEMANTICS: "S", CATEGORY_ID: "41" },
    ],
    DEAL_STAGE_99: [{ STATUS_ID: "C99:NEW", NAME: "Começo", SORT: "10", CATEGORY_ID: "99" }],
    SOURCE: [{ STATUS_ID: "WEB", NAME: "Site" }],
  };
  const chamadas: string[] = [];

  function pagina<T extends P>(lista: T[], filtro: P = {}): T[] {
    let l = lista.filter((x) => {
      if (filtro[">ID"] !== undefined && !(Number(x.ID) > Number(filtro[">ID"] || 0))) return false;
      if (filtro.CLOSED && x.CLOSED !== filtro.CLOSED) return false;
      if (filtro.CATEGORY_ID !== undefined && String(x.CATEGORY_ID) !== String(filtro.CATEGORY_ID)) return false;
      if (filtro[">=DATE_MODIFY"] && new Date(x.DATE_MODIFY) < new Date(filtro[">=DATE_MODIFY"])) return false;
      return true;
    });
    l = l.sort((a, b) => Number(a.ID) - Number(b.ID));
    return l.slice(0, 50);
  }

  function bitrix(metodo: string, p: P): unknown {
    chamadas.push(metodo);
    switch (metodo) {
      case "user.get": throw new Error("insufficient_scope");
      case "crm.dealcategory.list": return [{ ID: "25", NAME: "Pré-Vendas (Bitrix)" }, { ID: "41", NAME: "Operações" }, { ID: "99", NAME: "Funil novo" }];
      case "crm.dealcategory.default.get": return { ID: 0, NAME: "Comercial 1 - Se tu for eu vou" };
      case "crm.status.list": return status[p.filter.ENTITY_ID] || [];
      case "crm.deal.list": return pagina(deals, p.filter);
      case "crm.contact.list": return (p.filter.ID as string[]).map((id) => ({ ID: id, NAME: `Pessoa ${id}`, PHONE: [{ VALUE: `55119${id}` }] }));
      case "crm.stagehistory.list": return { items: pagina(historico, p.filter) };
      case "crm.timeline.comment.list": return comentarios.filter((c) => String(c.ENTITY_ID) === String(p.filter.ENTITY_ID));
      case "batch": {
        const result: P = {}; const erros: P = {};
        for (const [nome, c] of Object.entries(p.cmd as Record<string, string>)) {
          const [m, q] = c.split("?");
          const params = lerQuery(q || "", result);
          if (params.filter && params.filter[">ID"] === "") { erros[nome] = { error: "INVALID_ARG_VALUE" }; continue; }
          result[nome] = bitrix(m, params);
        }
        return { result, result_error: Object.keys(erros).length ? erros : [], result_next: {} };
      }
      default: throw new Error(`método inesperado: ${metodo}`);
    }
  }
  return { deals, historico, comentarios, bitrix, chamadas };
}

function bancoInicial(): Banco {
  return {
    qs_users: [{ id: "u-hugo", name: "Hugo", email: "hugo@x.com", role: "sdr", is_active: true }],
    qs_settings: [{ key: "bitrix_usuarios", value: { "hugo@x.com": "26499" } }],
    qs_leads: [{ id: "lead-7", bitrix_id: "7" }],
    kb_funis: [
      { id: "bx-25", bitrix_category_id: 25, nome: "Pré-Vendas - Comercial", setores: ["comercial"], ordem: 1, ativo: true },
      { id: "bx-0", bitrix_category_id: 0, nome: "Comercial 1", setores: ["comercial"], ordem: 2, ativo: true },
      { id: "bx-41", bitrix_category_id: 41, nome: "Operações", setores: ["operacional"], ordem: 12, ativo: true },
      { id: "bx-33", bitrix_category_id: 33, nome: "Tecnologia", setores: [], ordem: 16, ativo: true },
    ],
    kb_etapas: [], kb_cartoes: [], kb_eventos: [], kb_sync_estado: [], kb_campos: [],
  };
}

test("importação completa: estrutura → abertos → fechados → histórico → comentários → pronta; depois incremental", async () => {
  const m = mundo();
  const banco = bancoInicial();
  const f = ligarFetch({ banco, bitrix: m.bitrix });
  try {
    const r1 = await rodarSync({ prazoMs: 45_000 });
    assert.equal(r1.ok, true, JSON.stringify(r1));

    // Estrutura: nomes do Bitrix, setores/ordem do QS intocados, funil novo sem setor, sumido inativo.
    const funil = (id: string) => banco.kb_funis.find((x) => x.id === id)!;
    assert.equal(funil("bx-25").nome, "Pré-Vendas (Bitrix)");
    assert.deepEqual(funil("bx-25").setores, ["comercial"]);
    assert.equal(funil("bx-25").ordem, 1);
    assert.equal(funil("bx-0").nome, "Comercial 1 - Se tu for eu vou");
    assert.deepEqual(funil("bx-99").setores, []);
    assert.equal(funil("bx-33").ativo, false);
    assert.equal(banco.kb_etapas.length, 6);
    assert.equal(banco.kb_etapas.find((e) => e.id === "C41:WON")!.semantica, "ganho");

    // Cartões.
    assert.equal(banco.kb_cartoes.length, 120);
    const c7 = banco.kb_cartoes.find((c) => c.bitrix_deal_id === 7)!;
    assert.equal(c7.lead_id, "lead-7");
    assert.equal(c7.responsavel_id, "u-hugo");
    assert.equal(c7.contato_nome, "Pessoa 1007");
    assert.equal(c7.fonte, "Site");
    assert.equal(banco.kb_cartoes.filter((c) => c.fechado).length, 40);

    // Histórico (o do negócio apagado é ignorado) e comentários só dos abertos.
    assert.equal(banco.kb_eventos.filter((e) => String(e.bitrix_ref).startsWith("hist:")).length, 120);
    const coms = banco.kb_eventos.filter((e) => e.tipo === "comentario");
    assert.deepEqual(coms.map((e) => e.texto), ["✅ pago"]);
    assert.equal(coms[0].quem_nome, "Hugo");

    const imp = banco.kb_sync_estado.find((e) => e.chave === "importacao")!.valor as any;
    assert.equal(imp.fase, "pronta");
    assert.equal(imp.contagem.abertos, 80);
    assert.equal(imp.contagem.fechados, 40);

    // Incremental: o negócio 1 mudou de coluna no Bitrix.
    m.deals[0] = { ...m.deals[0], STAGE_ID: "C25:LOSE", CLOSED: "Y", DATE_MODIFY: new Date().toISOString() };
    m.historico.push({ ID: 5001, TYPE_ID: 2, OWNER_ID: 1, CREATED_TIME: new Date().toISOString(), CATEGORY_ID: 25, STAGE_ID: "C25:LOSE" });
    m.comentarios.push({ ID: "3", ENTITY_ID: 1, ENTITY_TYPE: "deal", CREATED: new Date().toISOString(), COMMENT: "desistiu", AUTHOR_ID: "26499" });
    const r2 = await rodarSync({ prazoMs: 45_000 });
    assert.equal(r2.ok, true, JSON.stringify(r2));
    const c1 = banco.kb_cartoes.find((c) => c.bitrix_deal_id === 1)!;
    assert.equal(c1.etapa_id, "C25:LOSE");
    assert.equal(c1.fechado, true);
    const ev = banco.kb_eventos.find((e) => e.bitrix_ref === "hist:5001")!;
    assert.equal((ev.dados as any).de, null, "de vazio no lote: o SQL (0499) completa pela linha anterior");
    assert.ok(banco.kb_eventos.some((e) => e.bitrix_ref === "com:3"), "comentário novo do negócio mexido");
    assert.equal(banco.kb_eventos.filter((e) => e.bitrix_ref === "com:1").length, 1, "sem duplicar");
    assert.ok(!m.chamadas.some((x) => /\.(add|update|delete)$/.test(x)), "a sincronização só LÊ o Bitrix");
  } finally {
    f.desligar();
  }
});

test("duas rodadas ao mesmo tempo: a segunda desiste (trava)", async () => {
  const m = mundo();
  const banco = bancoInicial();
  banco.kb_sync_estado.push({ chave: "trava", valor: { por: "outro" }, atualizado_em: new Date().toISOString() });
  const f = ligarFetch({ banco, bitrix: m.bitrix });
  try {
    const r = await rodarSync({ prazoMs: 45_000 });
    assert.match(String(r.pulado), /Outra sincronização/);
    assert.equal(banco.kb_cartoes.length, 0);
  } finally {
    f.desligar();
  }
});

test("Bitrix caiu no meio: a rodada para sem perder o que andou, anota o erro e solta a trava", async () => {
  const m = mundo();
  const banco = bancoInicial();
  const f = ligarFetch({
    banco,
    bitrix: (metodo, p) => {
      if (metodo === "batch" && String(Object.values(p.cmd)[0]).includes("filter[CLOSED]=Y")) throw new Error("caiu");
      return m.bitrix(metodo, p);
    },
  });
  try {
    const r = await rodarSync({ prazoMs: 45_000 });
    assert.equal(r.ok, false);
    assert.match(r.erro, /próxima rodada continua/);
    const imp = banco.kb_sync_estado.find((e) => e.chave === "importacao")!.valor as any;
    assert.equal(imp.fase, "fechados");
    assert.equal(imp.contagem.abertos, 80);
    assert.match(imp.ultimo_erro.msg, /caiu/);
    assert.equal(banco.kb_cartoes.length, 80);
    const trava = banco.kb_sync_estado.find((e) => e.chave === "trava")!;
    assert.equal(trava.atualizado_em, "1970-01-01T00:00:00Z");
  } finally {
    f.desligar();
  }
});
