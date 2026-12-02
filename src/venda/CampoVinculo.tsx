// src/venda/CampoVinculo.tsx
// -----------------------------------------------------------------------------
// 02/12 (Bruno): "É o quê de [titular / outra pessoa]? [vínculo]". Antes só dava
// pra dizer o vínculo com o titular; agora cada acompanhante escolhe DE QUEM
// (exemplo real: 3 casais — o casal 2 e o 3 são cônjuges entre si). Padrão = o
// titular, como sempre foi. Um componente só pra QuemViaja, DadosDoViajante
// (expedição e outros itens) e o "Quem vai" do cartão (EditarQuemVai).
// `vinculo_de` = a chave da outra pessoa na mesma lista ("" = titular); o banco
// traduz (0445).
// -----------------------------------------------------------------------------
import { VINCULOS_VIAJANTE, type VinculoViajante } from "./vendaRegras";

export default function CampoVinculo({ vinculo, vinculoDe, titular, outros, onMudar, obrigatorio = false, marcarFalta = false }: {
  vinculo: VinculoViajante;
  vinculoDe: string;
  /** Nome do titular (quem comprou). */
  titular: string;
  /** As OUTRAS pessoas da lista (sem o titular e sem esta). */
  outros: readonly { chave: string; nome: string }[];
  onMudar: (p: { vinculo?: VinculoViajante; vinculo_de?: string }) => void;
  obrigatorio?: boolean;
  marcarFalta?: boolean;
}) {
  const nomeTitular = titular.trim() || "quem comprou";
  const deQuem = outros.some((o) => o.chave === vinculoDe) ? vinculoDe : "";
  return (
    <div className="block">
      <span className="block text-xs font-semibold mb-1.5" style={{ color: "var(--ink2)" }}>
        {outros.length ? "É o quê de quem?" : `É o quê de ${nomeTitular}?`}{obrigatorio ? " *" : ""}
      </span>
      <div className="flex flex-wrap items-center gap-2">
        <select className="rel-input flex-1 min-w-[130px]" value={vinculo} aria-label="Vínculo" aria-invalid={(marcarFalta && !vinculo) || undefined}
          style={marcarFalta && !vinculo ? { borderColor: "var(--err-ink)" } : undefined}
          onChange={(e) => onMudar({ vinculo: e.target.value as VinculoViajante })}>
          <option value="">Escolha…</option>
          {Object.entries(VINCULOS_VIAJANTE).map(([k, r]) => <option key={k} value={k}>{r}</option>)}
        </select>
        {outros.length > 0 && (
          <>
            <span className="text-[13px]" style={{ color: "var(--ink2)" }}>de</span>
            <select className="rel-input flex-1 min-w-[150px]" value={deQuem} aria-label="De quem"
              onChange={(e) => onMudar({ vinculo_de: e.target.value })}>
              <option value="">{nomeTitular} (titular)</option>
              {outros.map((o, i) => <option key={o.chave} value={o.chave}>{o.nome.trim() || `Pessoa ${i + 2} (sem nome)`}</option>)}
            </select>
          </>
        )}
      </div>
    </div>
  );
}
