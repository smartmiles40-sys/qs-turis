// src/cancelamento/CancelarVendaModal.tsx
// A janela ÚNICA de "Cancelar venda" (0433). Abre de qualquer área com o ponto de
// partida dela (passageiro da expedição, venda do QS, viagem do Rel), mostra quem
// sai junto (mesma venda / mesmo negócio do Bitrix / mesma viagem), o que já foi
// pago e pede o motivo. Venda feita no QS sai INTEIRA (não dá pra tirar só uma
// pessoa por aqui — isso é "Editar quem vai").
// 30/11: mostra quem sai junto quando a venda do QS sai inteira, e depois de
// cancelar leva o card do closer pro Bitrix NA HORA (sem esperar o cron).
import { useEffect, useMemo, useState } from "react";
import { Aviso, Botao, Campo, Etiqueta, Modal } from "@/rel/ui";
import {
  brl, cancelarVendaUnico, dataBr, mensagemCancelamento, previaCancelamento,
  type AreaCancelamento, type Previa, type ResultadoCancelamentoUnico,
} from "./api";
import { espelharCancelamentoNoBitrix } from "@/venda/apiExtra";

type Props = {
  aberto: boolean;
  area: AreaCancelamento;
  passageiros?: string[];
  vendas?: string[];
  viagem?: string | null;
  titulo?: string;
  onFechar: () => void;
  onFeito: (r: ResultadoCancelamentoUnico, mensagem: string) => void;
};

export default function CancelarVendaModal({ aberto, area, passageiros, vendas, viagem, titulo, onFechar, onFeito }: Props) {
  const [previa, setPrevia] = useState<Previa | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [marcados, setMarcados] = useState<Set<string>>(new Set());
  const [motivo, setMotivo] = useState("");
  const [rodando, setRodando] = useState(false);
  const chave = `${(passageiros ?? []).join(",")}|${(vendas ?? []).join(",")}|${viagem ?? ""}`;

  useEffect(() => {
    if (!aberto) return;
    let vivo = true;
    setPrevia(null); setErro(null); setMotivo("");
    previaCancelamento({ passageiros, vendas, viagem })
      .then((p) => {
        if (!vivo) return;
        setPrevia(p);
        setMarcados(new Set(p.passageiros.filter((x) => x.sugerido).map((x) => x.id)));
      })
      .catch((e) => vivo && setErro(e instanceof Error ? e.message : "Erro ao carregar"));
    return () => { vivo = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aberto, chave]);

  const ativos = useMemo(() => (previa?.passageiros ?? []).filter((p) => !p.ja_cancelado), [previa]);
  const jaCancelados = useMemo(() => (previa?.passageiros ?? []).filter((p) => p.ja_cancelado), [previa]);
  // Venda do QS: as pessoas dela andam juntas.
  const alternar = (id: string) => {
    const p = ativos.find((x) => x.id === id);
    if (!p) return;
    setMarcados((s) => {
      const n = new Set(s);
      const grupo = p.venda_id ? ativos.filter((x) => x.venda_id === p.venda_id).map((x) => x.id) : [id];
      const ligar = !n.has(id);
      grupo.forEach((g) => (ligar ? n.add(g) : n.delete(g)));
      return n;
    });
  };

  const escolhidos = ativos.filter((p) => marcados.has(p.id));
  const vendasEscolhidas = useMemo(() => {
    const s = new Set<string>(vendas ?? []);
    escolhidos.forEach((p) => p.venda_id && s.add(p.venda_id));
    return [...s].filter((id) => (previa?.vendas ?? []).some((v) => v.id === id));
  }, [escolhidos, vendas, previa]);
  // 30/11: quem sai junto em cada venda do QS escolhida (as pessoas dela andam juntas).
  const saemJuntos = useMemo(() => vendasEscolhidas.map((vid) => {
    const nomes = ativos.filter((p) => p.venda_id === vid).map((p) => p.nome);
    return { vendaId: vid, nomes };
  }), [vendasEscolhidas, ativos]);
  const pagoPax = escolhidos.reduce((s, p) => s + (p.venda_id ? 0 : p.valor_pago), 0);
  const pagoVendas = (previa?.vendas ?? []).filter((v) => vendasEscolhidas.includes(v.id)).reduce((s, v) => s + v.pago, 0);
  const pago = pagoPax + pagoVendas;
  const viagens = viagem ? [viagem] : [];
  const nada = escolhidos.length === 0 && vendasEscolhidas.length === 0 && viagens.length === 0;
  const podeConfirmar = !nada && motivo.trim().length >= 3 && !rodando;

  const confirmar = async () => {
    setRodando(true); setErro(null);
    try {
      const r = await cancelarVendaUnico({
        passageiros: escolhidos.filter((p) => !p.venda_id).map((p) => p.id),
        vendas: vendasEscolhidas, viagens, motivo, area,
      });
      // O card do closer (venda com cartão) sai da coluna de venda no Bitrix agora. Best-effort: se falhar, o cartão fica "pendente".
      const comCartao = (previa?.vendas ?? []).some((v) => vendasEscolhidas.includes(v.id) && v.negocio_id);
      const bx = comCartao && r.id ? await espelharCancelamentoNoBitrix(r.id).catch(() => null) : null;
      const extra = !comCartao ? "" : bx?.ok ? " O card do closer no Bitrix já foi atualizado." : " O card do closer no Bitrix ficou pendente de envio.";
      onFeito(r, mensagemCancelamento(r) + extra);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Erro ao cancelar");
    } finally { setRodando(false); }
  };

  return (
    <Modal aberto={aberto} titulo={titulo ?? "Cancelar venda"} onFechar={onFechar} largura={620}
      rodape={<>
        <Botao onClick={onFechar} disabled={rodando}>Voltar</Botao>
        <Botao variante="perigo" disabled={!podeConfirmar} onClick={confirmar}>
          {rodando ? "Cancelando…" : escolhidos.length ? `Cancelar venda de ${escolhidos.length} pessoa${escolhidos.length > 1 ? "s" : ""}` : "Cancelar venda"}
        </Botao>
      </>}>
      <div className="space-y-4">
        <p className="text-[13px] leading-snug" style={{ color: "var(--ink2)" }}>
          Cancela em <b>todo o sistema</b>: a vaga volta na expedição, a pessoa sai da viagem do Rel, as parcelas a receber são
          canceladas, a comissão para de contar e o acesso ao portal expira. Fica registrado quem cancelou e por quê.
        </p>

        {erro && <Aviso tom="erro">{erro}</Aviso>}
        {!previa && !erro && <p className="text-[13px]" style={{ color: "var(--ink3)" }}>Carregando…</p>}

        {previa && (
          <>
            <div>
              <p className="text-xs font-semibold mb-1.5" style={{ color: "var(--ink2)" }}>Quem sai</p>
              {ativos.length === 0 && (
                <p className="text-[13px]" style={{ color: "var(--ink3)" }}>
                  {viagem ? "Nenhum passageiro ativo ligado: cancela só a viagem do Rel." : "Ninguém ativo para cancelar."}
                </p>
              )}
              <div className="rounded-lg border divide-y" style={{ borderColor: "var(--line)" }}>
                {ativos.map((p) => (
                  <label key={p.id} className="flex items-start gap-2.5 px-3 py-2 cursor-pointer rel-linha">
                    <input type="checkbox" className="mt-1" checked={marcados.has(p.id)} onChange={() => alternar(p.id)} />
                    <span className="flex-1 min-w-0">
                      <span className="block text-[13px] font-semibold" style={{ color: "var(--ink)" }}>{p.nome}</span>
                      <span className="flex flex-wrap items-center gap-1.5 mt-0.5 text-[12px]" style={{ color: "var(--ink3)" }}>
                        {p.expedicao && <span>{p.expedicao}{p.embarque ? ` · ${dataBr(p.embarque)}` : ""}</span>}
                        <Etiqueta>{p.status}</Etiqueta>
                        {p.tipo !== "Pagante" && <Etiqueta tom="aviso">{p.tipo}</Etiqueta>}
                        {p.venda_id ? <Etiqueta tom="rel">venda do QS (sai inteira)</Etiqueta> : p.bitrix_deal_id ? <span>Bitrix #{p.bitrix_deal_id}</span> : null}
                        {p.valor_pago > 0 && <span>pago {brl(p.valor_pago)}</span>}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
              {jaCancelados.length > 0 && (
                <p className="text-[12px] mt-1.5" style={{ color: "var(--ink3)" }}>
                  Já cancelado{jaCancelados.length > 1 ? "s" : ""}: {jaCancelados.map((p) => p.nome).join(", ")}.
                </p>
              )}
            </div>

            {saemJuntos.length > 0 && (
              <div className="rounded-lg p-3 text-[12.5px] space-y-1" style={{ background: "var(--card2)", color: "var(--ink2)" }}>
                <p className="font-semibold" style={{ color: "var(--ink)" }}>A venda do QS sai inteira — saem juntos:</p>
                {saemJuntos.map((g) => (
                  <p key={g.vendaId}>
                    {g.nomes.length ? g.nomes.join(", ") : "Venda sem passageiro de expedição: saem os itens dela (aéreo, seguro, hospedagem…)."}
                  </p>
                ))}
              </div>
            )}

            {previa.viagens.length > 0 && (
              <div className="text-[12.5px]" style={{ color: "var(--ink3)" }}>
                Viagem do Rel: {previa.viagens.map((v) => `${v.titulo}${v.status !== "ativa" ? ` (${v.status})` : ""}`).join(" · ")}
                {" "}— sai da viagem; se não sobrar ninguém, a viagem é cancelada.
              </div>
            )}

            {pago > 0 ? (
              <Aviso>Já foram pagos <b>{brl(pago)}</b>. O pago <b>não</b> é estornado aqui: vai para o Financeiro decidir
                (reembolso, multa ou crédito) em <b>Cancelamentos</b>.</Aviso>
            ) : !nada ? (
              <p className="text-[12.5px]" style={{ color: "var(--ink3)" }}>Nenhum valor pago registrado no sistema.</p>
            ) : null}

            <Campo rotulo="Motivo do cancelamento (obrigatório)">
              <textarea className="rel-input" rows={3} value={motivo} onChange={(e) => setMotivo(e.target.value)}
                placeholder="Ex.: cliente desistiu por motivo de saúde; pediu reembolso." />
            </Campo>
          </>
        )}
      </div>
    </Modal>
  );
}
