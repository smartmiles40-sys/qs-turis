// Saúde dos números na Meta (0519, 10/12/2026) — regras puras da trava.
import { test } from "node:test";
import assert from "node:assert/strict";
import { motivoDaTrava, travaDaRestricao, errosDaSaude, podeEnviarMensagem } from "../api/_metaSaude.js";

const agora = Date.parse("2026-12-10T15:00:00Z");
const depois = new Date(agora + 86_400_000).toISOString();
const antes = new Date(agora - 60_000).toISOString();

test("restrição de marketing barra só modelo de MARKETING", () => {
  const n = { marketing_travado_ate: depois, travado_tudo_ate: null };
  assert.match(String(motivoDaTrava(n, "MARKETING", agora)), /MARKETING/);
  assert.equal(motivoDaTrava(n, "UTILITY", agora), null);
  assert.equal(motivoDaTrava(n, null, agora), null);
});

test("restrição de tudo barra qualquer modelo", () => {
  const n = { marketing_travado_ate: null, travado_tudo_ate: depois };
  assert.ok(motivoDaTrava(n, "UTILITY", agora));
  assert.ok(motivoDaTrava(n, "MARKETING", agora));
});

test("trava vencida não barra; número sem registro não barra", () => {
  assert.equal(motivoDaTrava({ marketing_travado_ate: antes, travado_tudo_ate: antes }, "MARKETING", agora), null);
  assert.equal(motivoDaTrava(null, "MARKETING", agora), null);
});

test("tipo de restrição da Meta → tipo de trava", () => {
  assert.equal(travaDaRestricao("RESTRICTED_BIZ_INITIATED_MESSAGING"), "tudo");
  assert.equal(travaDaRestricao("RESTRICTED_MARKETING_MESSAGING"), "marketing");
  assert.equal(travaDaRestricao("RESTRICTED_ADD_PHONE_NUMBER_ACTION"), null);
  assert.equal(travaDaRestricao("RESTRICTED_CUSTOMER_INITIATED_MESSAGING"), null);
});

test("health_status achatado em lista de erros", () => {
  const e = errosDaSaude({
    can_send_message: "LIMITED",
    entities: [
      { entity_type: "PHONE_NUMBER", errors: [{ error_code: 141006, error_description: "Nome não aprovado", possible_solution: "Peça revisão" }] },
      { entity_type: "WABA", can_send_message: "AVAILABLE" },
    ],
  });
  assert.equal(e.length, 1);
  assert.equal(e[0].codigo, 141006);
  assert.equal(e[0].onde, "phone_number");
  assert.deepEqual(errosDaSaude(null), []);
});

test("LIMITED só por erro de ligação (SIP) conta como envio liberado", () => {
  const sip = [{ codigo: 138024, texto: "WhatsApp Business calling cannot use SIP because it is not enabled" },
               { codigo: 138025, texto: "This app cannot use SIP for WhatsApp Business calling" }];
  assert.equal(podeEnviarMensagem("LIMITED", sip), "AVAILABLE");
  assert.equal(podeEnviarMensagem("LIMITED", [...sip, { codigo: 141006, texto: "Display name not approved" }]), "LIMITED");
  assert.equal(podeEnviarMensagem("LIMITED", []), "LIMITED");
  assert.equal(podeEnviarMensagem("BLOCKED", [{ codigo: 131031, texto: "Account locked" }]), "BLOCKED");
});
