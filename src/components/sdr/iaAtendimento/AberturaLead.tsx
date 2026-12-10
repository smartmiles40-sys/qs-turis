// src/components/sdr/iaAtendimento/AberturaLead.tsx
// -----------------------------------------------------------------------------
// ABERTURA DO LEAD NOVO (Bruno, 10/12/2026): lead do formulário que não escreve
// em 1 minuto recebe um modelo aprovado pelo número do SDR dono; se escreve,
// a IA atende direto. Aqui: ligar/desligar, escolher o modelo de cada SDR e
// ver o que aconteceu com os últimos leads. A regra mora em api/_aberturaLead.js.
// -----------------------------------------------------------------------------

import { useCallback, useEffect, useState } from "react";
import { notifyError, notifySuccess } from "@/lib/qs/notify";
import { ESTILO, chamarIa, nomeCurtoSdr, quando, type Sdr } from "./dados";

interface Modelo { nome: string; idioma: string; categoria: string; corpo: string; variaveis: string[] }
interface Escolha { nome: string; idioma: string; params: Record<string, string> }
interface Config { ativo: boolean; espera_s: number; teto_dia: number; modelos: Record<string, Escolha> }
interface Ultima { lead_id: string; sdr_id: string | null; estado: string; motivo: string | null; modelo: string | null; criado_em: string; lead: { full_name: string | null; first_name: string | null } | null }
interface Resposta { config: Config; numeros: { sdr_id: string; modelos: Modelo[] }[]; ultimas: Ultima[] }

const APELIDOS: { valor: string; rotulo: string }[] = [
  { valor: "{{primeiro_nome}}", rotulo: "Primeiro nome do cliente" },
  { valor: "{{sdr}}", rotulo: "Nome do SDR" },
  { valor: "{{expedicao}}", rotulo: "Expedição/destino do formulário" },
  { valor: "{{nome}}", rotulo: "Nome completo do cliente" },
];
const ESTADO: Record<string, { texto: string; cor: string }> = {
  enviado: { texto: "Mensagem enviada", cor: "var(--blue, #2563EB)" },
  cliente_escreveu: { texto: "Cliente escreveu antes: IA atende", cor: "var(--green, #16A34A)" },
  pulado: { texto: "Não enviou", cor: "var(--ink3, #6b7280)" },
  falhou: { texto: "Falhou: tarefa pro SDR", cor: "var(--red, #DC2626)" },
  processando: { texto: "Processando", cor: "var(--ink3, #6b7280)" },
};

export default function AberturaLead({ sdrs }: { sdrs: Sdr[] }) {
  const [dados, setDados] = useState<Resposta | null>(null);
  const [cfg, setCfg] = useState<Config | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [verUltimas, setVerUltimas] = useState(false);

  const carregar = useCallback(async () => {
    try {
      const r = await chamarIa<Resposta>({ acao: "abertura_ler" });
      setDados(r);
      setCfg(r.config);
    } catch (e) {
      notifyError(`Não li a abertura do lead: ${(e as Error).message}`);
    }
  }, []);
  useEffect(() => { void carregar(); }, [carregar]);

  if (!dados || !cfg) return <section className="rounded-xl p-4 text-sm" style={{ ...ESTILO.card, ...ESTILO.fraco }}>Carregando a abertura do lead novo…</section>;

  const salvar = async (novo: Config) => {
    setSalvando(true);
    try {
      const r = await chamarIa<{ config: Config }>({ acao: "abertura_salvar", config: novo });
      setCfg(r.config);
      notifySuccess(r.config.ativo ? "Abertura do lead novo salva e ligada." : "Abertura do lead novo salva (desligada).");
    } catch (e) {
      notifyError(`Não salvei: ${(e as Error).message}`);
    } finally {
      setSalvando(false);
    }
  };

  const escolher = (sdrId: string, nome: string) => {
    const m = dados.numeros.find((n) => n.sdr_id === sdrId)?.modelos.find((x) => x.nome === nome);
    const modelos = { ...cfg.modelos };
    if (!m) delete modelos[sdrId];
    else modelos[sdrId] = { nome: m.nome, idioma: m.idioma, params: Object.fromEntries(m.variaveis.map((v, i) => [v, i === 0 ? "{{primeiro_nome}}" : i === 1 ? "{{sdr}}" : ""])) };
    setCfg({ ...cfg, modelos });
  };
  const mudarParam = (sdrId: string, chave: string, valor: string) => {
    const atual = cfg.modelos[sdrId];
    if (!atual) return;
    setCfg({ ...cfg, modelos: { ...cfg.modelos, [sdrId]: { ...atual, params: { ...atual.params, [chave]: valor } } } });
  };
  const nomeSdr = (id: string | null) => nomeCurtoSdr(sdrs.find((s) => s.id === id)?.name);
  const comNumero = sdrs.filter((s) => dados.numeros.some((n) => n.sdr_id === s.id));
  const algumModelo = Object.keys(cfg.modelos).length > 0;

  return (
    <section className="rounded-xl p-4 space-y-3" style={ESTILO.card}>
      <div className="flex flex-wrap items-start gap-3">
        <div className="flex-1 min-w-[220px]">
          <h2 className="text-base font-semibold" style={{ color: "var(--ink, #111)" }}>Lead novo: primeiro contato em 1 minuto</h2>
          <p className="text-[12.5px]" style={ESTILO.fraco}>
            Lead do formulário que <b>escreve em até {cfg.espera_s} s</b>: nada de modelo, a IA atende na hora. Se <b>não escreve</b>, sai o modelo abaixo pelo número do SDR dono, e quando ele responder a IA atende.
            No primeiro atendimento a IA responde <b>a qualquer hora</b> (até 24 h depois de o lead chegar, enquanto nenhum SDR falou com ele).
          </p>
        </div>
        <button type="button" disabled={salvando || (!cfg.ativo && !algumModelo)} onClick={() => void salvar({ ...cfg, ativo: !cfg.ativo })}
          className="rounded-lg px-3 py-2 text-[13px] font-bold disabled:opacity-40"
          style={cfg.ativo ? { border: "1px solid var(--line, #e5e7eb)", color: "var(--ink, #111)" } : { background: "var(--green, #16A34A)", color: "var(--on-positive, #fff)" }}>
          {cfg.ativo ? "Desligar" : "Ligar"}
        </button>
      </div>
      <p className="text-[12.5px] font-semibold" style={{ color: cfg.ativo ? "var(--green, #16A34A)" : "var(--ink3, #6b7280)" }}>
        {cfg.ativo ? "Ligada" : algumModelo ? "Desligada" : "Desligada: escolha o modelo de pelo menos um SDR e salve"}
      </p>

      <div className="space-y-2">
        {!comNumero.length && <p className="text-sm" style={ESTILO.fraco}>Nenhum SDR com número conectado na Meta.</p>}
        {comNumero.map((s) => {
          const lista = dados.numeros.find((n) => n.sdr_id === s.id)?.modelos ?? [];
          const esc = cfg.modelos[s.id];
          const m = lista.find((x) => x.nome === esc?.nome);
          return (
            <div key={s.id} className="rounded-lg px-3 py-2 space-y-2" style={{ border: "1px solid var(--line, #e5e7eb)" }}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="flex-1 text-sm font-semibold" style={{ color: "var(--ink, #111)" }}>{s.name}</span>
                <select value={esc?.nome ?? ""} onChange={(e) => escolher(s.id, e.target.value)} className="rounded-lg border px-2 py-1.5 text-sm max-w-full" style={ESTILO.campo}>
                  <option value="">Sem mensagem automática</option>
                  {lista.map((x) => <option key={`${x.nome}-${x.idioma}`} value={x.nome}>{x.nome}{x.categoria ? ` (${x.categoria.toLowerCase()})` : ""}</option>)}
                </select>
              </div>
              {esc && !m && <p className="text-[12px]" style={{ color: "var(--red, #DC2626)" }}>O modelo "{esc.nome}" não está aprovado no número dela(e). Escolha outro.</p>}
              {m && (
                <>
                  <p className="whitespace-pre-wrap rounded-lg p-2 text-[12.5px]" style={{ background: "var(--card2, #f9fafb)", color: "var(--ink2, #374151)" }}>{m.corpo}</p>
                  {m.categoria?.toUpperCase() === "MARKETING" && (
                    <p className="text-[11.5px]" style={{ color: "var(--warn-ink, #92400E)" }}>Modelo de marketing: se o número estiver com restrição de marketing na Meta, ele não sai e vira tarefa pro SDR.</p>
                  )}
                  {m.variaveis.map((v) => (
                    <label key={v} className="flex flex-wrap items-center gap-2 text-xs font-semibold" style={ESTILO.medio}>
                      {`{{${v}}}`} =
                      <select value={APELIDOS.some((a) => a.valor === esc.params[v]) ? esc.params[v] : ""} onChange={(e) => mudarParam(s.id, v, e.target.value)}
                        className="rounded-lg border px-2 py-1 text-sm" style={ESTILO.campo}>
                        <option value="">Texto fixo…</option>
                        {APELIDOS.map((a) => <option key={a.valor} value={a.valor}>{a.rotulo}</option>)}
                      </select>
                      {!APELIDOS.some((a) => a.valor === esc.params[v]) && (
                        <input value={esc.params[v] ?? ""} onChange={(e) => mudarParam(s.id, v, e.target.value)} placeholder="texto que vai no lugar"
                          className="rounded-lg border px-2 py-1 text-sm" style={ESTILO.campo} />
                      )}
                    </label>
                  ))}
                </>
              )}
            </div>
          );
        })}
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs font-semibold" style={ESTILO.medio}>Esperar (segundos)
          <input type="number" min={30} max={600} value={cfg.espera_s} onChange={(e) => setCfg({ ...cfg, espera_s: Number(e.target.value) })} className="block mt-1 w-24 rounded-lg border px-2 py-1.5 text-sm" style={ESTILO.campo} />
        </label>
        <label className="text-xs font-semibold" style={ESTILO.medio}>Máximo por dia
          <input type="number" min={0} max={2000} value={cfg.teto_dia} onChange={(e) => setCfg({ ...cfg, teto_dia: Number(e.target.value) })} className="block mt-1 w-24 rounded-lg border px-2 py-1.5 text-sm" style={ESTILO.campo} />
        </label>
        <button type="button" disabled={salvando} onClick={() => void salvar(cfg)} className="rounded-lg px-3 py-2 text-[13px] font-bold text-white disabled:opacity-40" style={{ background: "var(--blue, #2563EB)" }}>
          Salvar
        </button>
        <button type="button" onClick={() => setVerUltimas((v) => !v)} className="text-[12.5px] underline" style={ESTILO.medio}>
          {verUltimas ? "Esconder" : "Últimos leads"} ({dados.ultimas.length})
        </button>
      </div>

      {verUltimas && (
        <ul className="divide-y text-[12.5px]" style={{ borderColor: "var(--line, #e5e7eb)" }}>
          {!dados.ultimas.length && <li className="py-2" style={ESTILO.fraco}>Nenhum lead passou por aqui ainda.</li>}
          {dados.ultimas.map((u) => {
            const e = ESTADO[u.estado] ?? { texto: u.estado, cor: "var(--ink3, #6b7280)" };
            return (
              <li key={u.lead_id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 py-2">
                <span className="flex-1 min-w-[160px]" style={{ color: "var(--ink, #111)" }}>
                  <b>{u.lead?.full_name || u.lead?.first_name || "Cliente"}</b>
                  <span className="block" style={ESTILO.fraco}>{nomeSdr(u.sdr_id)} · {quando(u.criado_em)}{u.motivo ? ` · ${u.motivo}` : ""}</span>
                </span>
                <span className="font-semibold" style={{ color: e.cor }}>{e.texto}</span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
