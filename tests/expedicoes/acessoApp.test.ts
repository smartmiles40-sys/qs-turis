// Acesso ao app do viajante visto pela equipe (0487): selo, textos e regras dos botões.
import { test } from "node:test";
import assert from "node:assert/strict";
import { dataCurta, estadoAcessoApp, mensagemErroAcesso, podeRevogar, type ResumoAcessoApp } from "../../src/expedicoes/acessoApp/acessoApp.ts";

const base = (x: Partial<ResumoAcessoApp> = {}): ResumoAcessoApp => ({
  cliente_id: "c1", tem_acesso: false, desde: null, origem: null, revogado_pela_equipe: false,
  primeiro_acesso_em: null, ultimo_acesso_em: null, sessoes_abertas: 0, link_gerado_em: null, link_pendente: false, acessos: [], ...x,
});
const linha = (x: Partial<ResumoAcessoApp["acessos"][number]> = {}) => ({
  id: "a1", venda_id: "v1", origem: "venda_consolidada" as const, criado_em: "2026-12-03T15:00:00Z", revogado_em: null,
  revogado_motivo: null, boas_vindas_status: "pendente" as const, boas_vindas_em: null, viagem: "Gramado", ...x,
});

test("data curta no fuso de São Paulo", () => {
  assert.equal(dataCurta("2026-12-04T01:30:00Z"), "03/12/2026");
  assert.equal(dataCurta(null), "—");
  assert.equal(dataCurta("lixo"), "—");
});

test("sem ficha → avisa e não mostra botões", () => {
  const e = estadoAcessoApp(null);
  assert.equal(e.rotulo, "Sem ficha");
  assert.equal(podeRevogar(null), false);
});

test("venda consolidada: tem acesso, desde, origem, ainda não entrou, boas-vindas na fila", () => {
  const e = estadoAcessoApp(base({ tem_acesso: true, desde: "2026-12-03T15:00:00Z", origem: "venda_consolidada", acessos: [linha()] }));
  assert.equal(e.rotulo, "Tem acesso");
  assert.equal(e.tom, "ok");
  assert.match(e.linhas[0], /Desde 03\/12\/2026 · venda consolidada/);
  assert.ok(e.linhas.includes("Ainda não entrou no app."));
  assert.ok(e.linhas.some((l) => /Boas-vindas na fila/.test(l)));
});

test("já entrou: mostra 1º e último acesso e aparelhos", () => {
  const e = estadoAcessoApp(base({ tem_acesso: true, desde: "2026-12-03T15:00:00Z", origem: "manual",
    primeiro_acesso_em: "2026-12-05T12:00:00Z", ultimo_acesso_em: "2026-12-06T12:00:00Z", sessoes_abertas: 2 }));
  assert.ok(e.linhas.some((l) => /1º acesso em 05\/12\/2026, último em 06\/12\/2026 · 2 aparelho/.test(l)));
  assert.ok(!e.linhas.includes("Ainda não entrou no app."));
});

test("venda cancelada: sem acesso com o motivo", () => {
  const e = estadoAcessoApp(base({ acessos: [linha({ revogado_em: "2026-12-10T12:00:00Z", revogado_motivo: "venda_cancelada", boas_vindas_status: "cancelada" })] }));
  assert.equal(e.rotulo, "Sem acesso");
  assert.equal(e.tom, "aviso");
  assert.match(e.linhas[0], /10\/12\/2026 \(venda cancelada\)/);
  assert.equal(podeRevogar(base({ acessos: [linha({ revogado_em: "x", revogado_motivo: "venda_cancelada" })] })), false);
});

test("revogado pela equipe → selo vermelho", () => {
  const e = estadoAcessoApp(base({ revogado_pela_equipe: true, acessos: [linha({ revogado_em: "x", revogado_motivo: "equipe" })] }));
  assert.deepEqual([e.rotulo, e.tom], ["Revogado", "erro"]);
});

test("revogar vale com acesso, convite pendente ou aparelho conectado", () => {
  assert.equal(podeRevogar(base({ tem_acesso: true })), true);
  assert.equal(podeRevogar(base({ link_pendente: true })), true);
  assert.equal(podeRevogar(base({ sessoes_abertas: 1 })), true);
  assert.equal(podeRevogar(base()), false);
});

test("erros viram frase pra equipe", () => {
  assert.match(mensagemErroAcesso(new Error("P0001 sem-permissao")), /Sem permissão/);
  assert.match(mensagemErroAcesso(new Error("PGRST202 Could not find the function public.app_acesso_da_pessoa")), /0487/);
  // 23/12: app sem endereço = app que não existe. A frase manda pro Portal do Viajante,
  // que é o acesso que funciona, em vez de mandar caçar configuração no servidor.
  for (const e of ["Falta APP_VIAJANTE_URL no servidor", "nao-configurado"]) {
    const m = mensagemErroAcesso(new Error(e));
    assert.match(m, /Portal do Viajante/, e);
    assert.doesNotMatch(m, /APP_VIAJANTE_URL|servidor/, e);
  }
  assert.equal(mensagemErroAcesso(new Error("Ficha não encontrada.")), "Ficha não encontrada.");
});
