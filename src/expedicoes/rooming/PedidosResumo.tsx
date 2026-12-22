// src/expedicoes/rooming/PedidosResumo.tsx
// Painel "Quem divide com quem" no topo do Rooming (Logística): cada dupla que
// fica junta aparece como um cartão com as duas fotos, o estado no hotel e de
// onde veio o pedido. E o botão pra TRAVAR duas pessoas na mão (22/12).
//
// Antes, a trava só nascia de uma declaração do passageiro (inscrição, venda ou
// app): se ninguém escrevia nada, não havia como dizer "estes dois ficam juntos".
// Aqui o Ops escolhe os dois e trava. Grava via exp_rooming_juntar (0497), a mesma
// RPC do Rooming guiado — vira "viajam juntos" (conexao_viagem_id), então:
//   · o gatilho do banco barra deixá-los em quartos diferentes no mesmo hotel;
//   · puxar um pro quarto leva o outro junto, porque o board já trata "pares".
// Soltar usa exp_rooming_separar.
//
// Sucede o PedidosDivisao.tsx, removido em 08/12 (d33d040). A leitura dos pedidos
// continua pura, em origem.ts.
import { useCallback, useMemo, useState, type ReactNode } from "react";
import { Avatar, Botao } from "@/rel/ui";
import { Selo } from "../ui";
import { useExp } from "../contexto";
import type { PassageiroRow } from "../lib/database";
import * as db from "./dados";
import { calcularPedidos, fraseDaFonte, type PedidoDivisao } from "./origem";
import type { Rooming } from "./calculos";
import { primeiroNome } from "./calculos";

const erroDe = (e: unknown) => (e instanceof Error ? e.message : "Algo deu errado");

function Ico({ children, t = 14 }: { children: ReactNode; t?: number }) {
  return (
    <svg width={t} height={t} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{children}</svg>
  );
}
const ELO = <><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" /><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" /></>;
const MAIS = <path d="M12 5v14M5 12h14" />;
const XIS = <path d="M18 6 6 18M6 6l12 12" />;
const SETA = <path d="m6 9 6 6 6-6" />;

/** Aberto/fechado fica guardado no navegador, como o useLocal do Rooming guiado. */
const CHAVE_ABERTO = "qs.rooming.quem-divide.aberto";
function useAberto(): [boolean, (v: boolean) => void] {
  const [aberto, set] = useState<boolean>(() => {
    try { return localStorage.getItem(CHAVE_ABERTO) !== "0"; } catch { return true; }
  });
  const trocar = useCallback((v: boolean) => {
    set(v);
    try { localStorage.setItem(CHAVE_ABERTO, v ? "1" : "0"); } catch { /* modo privado */ }
  }, []);
  return [aberto, trocar];
}

type Situacao = "juntos" | "separados" | "a_alocar" | "sem_quartos";

/** Os membros estão no mesmo quarto em todos os hotéis onde viajam juntos? */
function situacaoDoPedido(p: PedidoDivisao<PassageiroRow>, r: Rooming): Situacao {
  if (!r.trechos.length) return "sem_quartos";
  let algumFalta = false;
  for (const t of r.trechos) {
    const relevantes = new Set(r.paxRelevantes(t).map((x) => x.id));
    const aqui = p.membros.filter((m) => relevantes.has(m.id));
    if (aqui.length < 2) continue;
    const quartos = new Set<string>();
    for (const m of aqui) {
      const q = r.quartoDoPaxNoTrecho(m.id, t);
      if (q) quartos.add(q); else algumFalta = true;
    }
    if (quartos.size > 1) return "separados";
  }
  return algumFalta ? "a_alocar" : "juntos";
}

const SELO: Record<Situacao, { tom: "ok" | "erro" | "aviso" | "neutro"; texto: string }> = {
  juntos: { tom: "ok", texto: "mesmo quarto" },
  separados: { tom: "erro", texto: "quartos diferentes" },
  a_alocar: { tom: "aviso", texto: "falta alocar" },
  sem_quartos: { tom: "neutro", texto: "sem quartos ainda" },
};

/** Borda do cartão pela situação — o vermelho tem de saltar. */
const BORDA: Record<Situacao, string> = {
  juntos: "var(--line)",
  separados: "var(--err-ink)",
  a_alocar: "var(--warn-ink)",
  sem_quartos: "var(--line)",
};

export default function PedidosResumo({ expId, passageiros, r, recarregar }: {
  expId: string;
  passageiros: PassageiroRow[];
  r: Rooming;
  recarregar: () => Promise<void>;
}) {
  const { somenteLeitura, avisar } = useExp();
  const [aberto, setAberto] = useAberto();
  const [travando, setTravando] = useState(false);
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const [ocupado, setOcupado] = useState(false);

  const { pedidos, semPar, separados, semSexo } = useMemo(() => {
    const { pedidos, semPar } = calcularPedidos(passageiros);
    const separados = pedidos.filter((p) => situacaoDoPedido(p, r) === "separados").length;
    const semSexo = passageiros.filter((p) => !p.sexo).length;
    return { pedidos, semPar, separados, semSexo };
  }, [passageiros, r]);

  const nomeDe = (id: string) => passageiros.find((p) => p.id === id)?.nome_completo ?? null;
  const plural = (n: number, um: string, muitos: string) => `${n} ${n === 1 ? um : muitos}`;
  const ordenados = useMemo(
    () => [...passageiros].sort((x, y) => x.nome_completo.localeCompare(y.nome_completo, "pt-BR")),
    [passageiros],
  );

  async function fazer(acao: () => Promise<unknown>, ok: string) {
    setOcupado(true);
    try { await acao(); avisar(ok); await recarregar(); }
    catch (e) { avisar(erroDe(e), "erro"); }
    finally { setOcupado(false); }
  }

  async function travar() {
    if (!a || !b || a === b) return;
    await fazer(() => db.juntarPax(expId, [a, b], null), "Travados: vão ficar no mesmo quarto");
    setA(""); setB(""); setTravando(false);
  }

  if (!pedidos.length && !semPar.length && somenteLeitura) return null;

  return (
    <section className={`rounded-2xl p-3 ${aberto ? "space-y-3" : ""}`} style={{ border: "1px solid var(--line)", background: "var(--card)" }}>
      {/* Título — clicar minimiza */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button type="button" onClick={() => setAberto(!aberto)}
          className="flex items-center gap-1.5 text-[13px] font-semibold text-left"
          style={{ color: "var(--ink)" }}
          aria-expanded={aberto}
          title={aberto ? "Minimizar" : "Abrir"}>
          <span style={{ color: "var(--ink3)" }}><Ico t={15}>{ELO}</Ico></span>
          Quem divide com quem
          <span className="font-normal" style={{ color: "var(--ink3)" }}>
            · {plural(pedidos.length, "dupla", "duplas")}
            {semPar.length ? ` · ${plural(semPar.length, "pedido", "pedidos")} sem par` : ""}
          </span>
          {/* Fechado, o alerta continua à vista: é o que não pode passar batido. */}
          {!aberto && separados > 0 && (
            <span className="rounded-full px-1.5 py-0.5 text-[11px] font-semibold"
              style={{ background: "var(--err-bg)", color: "var(--err-ink)" }}>
              {separados} em quartos diferentes
            </span>
          )}
          <span style={{ color: "var(--ink3)", transform: aberto ? "none" : "rotate(-90deg)", transition: "transform .15s" }}>
            <Ico t={15}>{SETA}</Ico>
          </span>
        </button>
        {aberto && !somenteLeitura && !travando && (
          <Botao onClick={() => setTravando(true)}><Ico>{MAIS}</Ico> Manter juntos</Botao>
        )}
      </div>

      {/* Alerta de quem está separado */}
      {aberto && separados > 0 && (
        <p className="rounded-xl px-2.5 py-1.5 text-[12px] font-semibold"
          style={{ background: "var(--err-bg)", color: "var(--err-ink)" }}>
          {plural(separados, "dupla está", "duplas estão")} em quartos diferentes no mesmo hotel.
        </p>
      )}

      {/* Travar duas pessoas */}
      {aberto && travando && (
        <div className="rounded-xl p-2.5 space-y-2" style={{ background: "var(--card2)", border: "1px dashed var(--line)" }}>
          <p className="text-[12px]" style={{ color: "var(--ink2)" }}>
            Escolha duas pessoas. Elas passam a andar juntas: puxar uma pro quarto leva a outra, e o sistema não deixa separá-las.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Escolher valor={a} mudou={setA} opcoes={ordenados} excluir={b} />
            <span style={{ color: "var(--ink3)" }}><Ico>{ELO}</Ico></span>
            <Escolher valor={b} mudou={setB} opcoes={ordenados} excluir={a} />
            <Botao variante="primario" disabled={ocupado || !a || !b || a === b} onClick={() => void travar()}>Travar</Botao>
            <Botao disabled={ocupado} onClick={() => { setTravando(false); setA(""); setB(""); }}>Cancelar</Botao>
          </div>
        </div>
      )}

      {/* Duplas */}
      {aberto && pedidos.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {pedidos.map((p) => {
            const s = situacaoDoPedido(p, r);
            return (
              <li key={p.chave} className="rounded-xl p-2 min-w-[232px]"
                style={{ border: `1px solid ${BORDA[s]}`, background: "var(--card2)" }}>
                <div className="flex items-center gap-2">
                  <span className="flex -space-x-2">
                    {p.membros.slice(0, 4).map((m) => (
                      <span key={m.id} className="rounded-full" style={{ boxShadow: "0 0 0 2px var(--card2)" }}>
                        <Avatar nome={m.nome_completo} tamanho={26} />
                      </span>
                    ))}
                  </span>
                  <span className="flex-1 text-[12px] font-semibold leading-tight" style={{ color: "var(--ink)" }}>
                    {p.membros.map((m) => primeiroNome(m.nome_completo)).join(" + ")}
                  </span>
                  {!somenteLeitura && (
                    <button type="button" disabled={ocupado} title="Soltar: deixam de ficar obrigatoriamente juntos"
                      className="rounded-lg p-1" style={{ color: "var(--ink3)" }}
                      onClick={() => void fazer(() => db.separarPax(expId, p.membros.map((m) => m.id)), "Soltos: podem ficar em quartos diferentes")}>
                      <Ico t={13}>{XIS}</Ico>
                    </button>
                  )}
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-1">
                  <Selo tom={SELO[s].tom}>{SELO[s].texto}</Selo>
                </div>
                {p.fontes.map((f, i) => (
                  <p key={i} className="mt-1 text-[11px] leading-snug" style={{ color: "var(--ink3)" }}>
                    {fraseDaFonte(f, nomeDe)}
                  </p>
                ))}
              </li>
            );
          })}
        </ul>
      )}

      {/* Pedidos cujo par não foi achado */}
      {aberto && semPar.length > 0 && (
        <ul className="space-y-1">
          {semPar.map((p) => (
            <li key={`sp-${p.autor.id}-${p.campo}`} className="flex flex-wrap items-center gap-1.5 text-[12px]">
              <Avatar nome={p.autor.nome_completo} tamanho={22} />
              <span style={{ color: "var(--ink)" }}>{primeiroNome(p.autor.nome_completo)}</span>
              <Selo tom="aviso">sem par</Selo>
              <span style={{ color: "var(--ink3)" }}>
                escreveu “{p.nome}”, {p.motivo === "varios" ? "e há mais de uma pessoa com esse nome" : "que não achei na lista"}
              </span>
            </li>
          ))}
        </ul>
      )}

      {aberto && pedidos.length === 0 && semPar.length === 0 && (
        <p className="text-[12px]" style={{ color: "var(--ink3)" }}>
          Ninguém pediu pra dividir quarto com alguém. Use <strong>Manter juntos</strong> pra montar as duplas na mão.
        </p>
      )}

      {aberto && semSexo > 0 && (
        <p className="text-[11px]" style={{ color: "var(--ink3)" }}>
          {plural(semSexo, "pessoa está", "pessoas estão")} sem sexo informado — sem esse dado o sistema não sugere dupla entre quem não se conhece.
        </p>
      )}
    </section>
  );
}

function Escolher({ valor, mudou, opcoes, excluir }: {
  valor: string; mudou: (v: string) => void; opcoes: PassageiroRow[]; excluir: string;
}) {
  return (
    <select value={valor} onChange={(e) => mudou(e.target.value)}
      className="rounded-lg px-2 py-1.5 text-[12px]"
      style={{ border: "1px solid var(--line)", background: "var(--card)", color: "var(--ink)" }}>
      <option value="">escolha…</option>
      {opcoes.filter((p) => p.id !== excluir).map((p) => (
        <option key={p.id} value={p.id}>{p.nome_completo}</option>
      ))}
    </select>
  );
}
