// src/kanban/VendaNaFicha.tsx
// -----------------------------------------------------------------------------
// FICHA DO NEGÓCIO › "VENDA DESTE CLIENTE" (18/12/2026, Kanban como tela principal
// do closer, funil Comercial 1). Lógica em ./vendaPipeline, leitura em ./vendaApi.
//
//   • tem cartão no Pipeline e é seu (ou você é da gestão) → "Abrir a venda": o
//     MESMO painel do Pipeline (NegocioPainel), por cima do Kanban;
//   • é de outro closer → aviso de com quem está (a venda só ele e a gestão abrem);
//   • não tem → "Começar a venda" (o "Trazer do Bitrix" do Pipeline).
// -----------------------------------------------------------------------------
import { lazy, Suspense, useState } from "react";
import { Btn } from "@/components/ui";
import { CLOSER_CSS } from "@/closer/estilo";
import { comecarVenda } from "./vendaApi";
import { botaoDaVenda, ehCardDeFamiliar, selosDaVenda, type VendaDoCartaoKb } from "./vendaPipeline";
import type { KbCartao, UsuarioQs } from "./tipos";

const NegocioPainel = lazy(() => import("@/closer/NegocioPainel"));

/** Pode começar uma venda: closer, gestor ou admin (o servidor confere de novo). */
export const podeComecarVenda = (role: string | null | undefined) => role === "closer" || role === "gestor" || role === "admin";

export function BarraDaVenda({ cartao, venda, deal, usuario, usuarios, onAbrir, onComecou }: {
  cartao: KbCartao;
  /** undefined = carregando; null = sem cartão no Pipeline. */
  venda: VendaDoCartaoKb | null | undefined;
  deal: string | null;
  usuario: { id: string; role: string };
  usuarios: UsuarioQs[];
  /** detalhes = venda já fechada/encerrada: abre o painel para consultar, sem abrir o Registrar venda. */
  onAbrir: (negocioId: string, detalhes?: boolean) => void;
  onComecou: (texto: string) => void;
}) {
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  if (venda === undefined) return <div className="kb-venda"><span className="kb-venda__sub">Procurando a venda deste cliente…</span></div>;
  // A venda achada é a do "ID pai" (titular da família), não a deste negócio.
  const familiar = !!venda && ehCardDeFamiliar(cartao) && venda.deal_id !== deal;

  if (venda) {
    const selos = selosDaVenda(venda);
    const dono = venda.closer_nome || "outro closer";
    return (
      <div className="kb-venda" aria-label="Venda deste cliente">
        <div className="kb-venda__info">
          <b>Venda deste cliente{familiar ? " (no cartão do titular)" : ""}</b>
          {selos.length > 0 && <span className="kb-venda__sub">{selos.map((s) => s.texto).join(" · ")}</span>}
          {!venda.pode_ver && (
            <span className="kb-venda__aviso">Este cliente está com <b>{dono}</b>. Você vê o cartão, mas só {dono} ou a gestão abrem e lançam a venda.</span>
          )}
        </div>
        {venda.pode_ver && (() => {
          // 21/12 (Everton): venda fechada não é "lançar"; é consultar (pagamentos, links, contrato).
          const b = botaoDaVenda(venda);
          return <Btn variant="primary" title={b.dica} onClick={() => onAbrir(venda.negocio_id, b.detalhes)}>{b.texto}</Btn>;
        })()}
      </div>
    );
  }

  // Sem cartão no Pipeline
  if (!deal || !podeComecarVenda(usuario.role)) {
    return (
      <div className="kb-venda">
        <div className="kb-venda__info"><b>Este cliente ainda não tem venda no QS</b>
          <span className="kb-venda__sub">{deal ? "Quem começa a venda é o closer (ou a gestão)." : "O cartão não tem negócio no Bitrix."}</span></div>
      </div>
    );
  }
  const ehCloser = usuario.role === "closer";
  const resp = cartao.responsavel_id ? usuarios.find((u) => u.id === cartao.responsavel_id) : null;
  const closerDaGestao = !ehCloser && resp?.role === "closer" ? resp : null;

  async function comecar() {
    if (!deal) return;
    setOcupado(true); setErro(null);
    try {
      const r = await comecarVenda(deal, ehCloser ? null : closerDaGestao?.id ?? null);
      if (r.comOutro) {
        onComecou(`${r.cliente || "Este cliente"} já está com ${r.com} no Pipeline. Se for seu, peça pra ${r.com} ou pra gestão trocar o responsável.`);
        return;
      }
      // 18/12 (pedido do usuário): criou a venda → já abre direto, sem o segundo clique.
      onComecou(`Venda criada${r.com ? ` com ${r.com}` : ""}.`);
      if (r.negocioId) onAbrir(r.negocioId);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não deu pra começar a venda.");
    } finally {
      setOcupado(false);
    }
  }

  return (
    <div className="kb-venda">
      <div className="kb-venda__info">
        <b>Este cliente ainda não tem venda no QS</b>
        <span className="kb-venda__sub">
          {ehCloser ? "Ao começar, a venda fica com você: cotação, proposta, venda, Pix e contrato."
            : closerDaGestao ? `Ao começar, a venda fica com ${closerDaGestao.name} (responsável do cartão).`
              : "Pra começar, o responsável do cartão precisa ser um closer. Troque o responsável no campo da ficha."}
        </span>
        {erro && <span className="kb-erro-txt">{erro}</span>}
      </div>
      <Btn variant="primary" disabled={ocupado || (!ehCloser && !closerDaGestao)} onClick={() => void comecar()}>
        {ocupado ? "Abrindo a venda…" : "Lançar Venda"}
      </Btn>
    </div>
  );
}

/** O painel do Pipeline por cima do Kanban, com "Voltar ao cartão do Kanban". */
export function PainelDaVenda({ negocioId, titulo, onVoltar, detalhes = false }: { negocioId: string; titulo: string; onVoltar: () => void; detalhes?: boolean }) {
  // Lead, proposta e solicitação abrem em outra aba: o Kanban fica aqui.
  const abrir = (hash: string) => window.open(`/${hash}`, "_blank", "noopener");
  return (
    <div className="kb-painel" role="dialog" aria-modal="true" aria-label="Venda do cliente">
      <style>{CLOSER_CSS}</style>
      <div className="kb-painel__topo">
        <Btn size="sm" variant="ghost" onClick={onVoltar}>← Voltar ao cartão do Kanban</Btn>
        <span className="kb-painel__trilha">Kanban › Comercial 1 › {titulo}</span>
      </div>
      <div className="kb-painel__corpo">
        <Suspense fallback={<p style={{ color: "var(--muted)", fontSize: 13 }}>Carregando a venda…</p>}>
          <NegocioPainel id={negocioId} onVoltar={onVoltar} abrirRegistrar={!detalhes} links={{
            onAbrirLead: (id) => abrir(`#closer/lead/${encodeURIComponent(id)}`),
            onNovaProposta: (id) => abrir(`#closer/proposta-nova/${encodeURIComponent(id)}`),
            onAbrirProposta: (id) => abrir(`#closer/propostas/${encodeURIComponent(id)}`),
            onAbrirSolicitacao: (id) => abrir(`#closer/solicitacoes/${encodeURIComponent(id)}`),
          }} />
        </Suspense>
      </div>
    </div>
  );
}
