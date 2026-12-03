// Questionário de saúde do formulário público de inscrição (portado do
// SaudeCampos do sistema-expedicoes). Versão do portal: só as perguntas Sim/Não +
// detalhes. O anexo do certificado de Febre Amarela NÃO mora aqui — no form público
// ele é escolhido no Inscricao.tsx e sobe como anexo "certificado" no envio.
import type { SaudePassageiro } from "@/expedicoes/lib/database";
import { PERGUNTAS_SAUDE } from "@/expedicoes/lib/saude";
import { cn, Input, Label } from "../ui";

type SaudeCampoKey = keyof SaudePassageiro;

export { PERGUNTAS_SAUDE };

export function SaudeCampos({ value, onChange }: { value: SaudePassageiro; onChange: (next: SaudePassageiro) => void }) {
  const setCampo = (campo: SaudeCampoKey, v: string) => onChange({ ...value, [campo]: v });
  return (
    <div className="space-y-2.5">
      {PERGUNTAS_SAUDE.map((q) => {
        const val = value[q.campo] ?? "";
        return (
          <div key={q.campo} className="space-y-1.5 rounded-md border border-border/70 p-2.5">
            <Label className="text-[12px] leading-snug">{q.pergunta}</Label>
            <div className="flex gap-1.5">
              {(["Sim", "Não"] as const).map((opt) => (
                <button
                  type="button"
                  key={opt}
                  onClick={() => setCampo(q.campo, val === opt ? "" : opt)}
                  className={cn(
                    "px-3 py-1 rounded-md border text-[12px] transition-colors",
                    val === opt ? "bg-foreground text-background border-foreground" : "border-border hover:bg-muted",
                  )}
                >
                  {opt}
                </button>
              ))}
            </div>
            {q.detalheCampo && val === "Sim" && (
              <div className="space-y-1 pt-0.5">
                <Label className="text-[11px] text-muted-foreground">{q.detalhePergunta}</Label>
                <Input
                  value={value[q.detalheCampo] ?? ""}
                  onChange={(e) => setCampo(q.detalheCampo as SaudeCampoKey, e.target.value)}
                />
              </div>
            )}
            {q.detalhe2Campo && val === "Sim" && (
              <div className="space-y-1 pt-0.5">
                <Label className="text-[11px] text-muted-foreground">{q.detalhe2Pergunta}</Label>
                <Input
                  value={value[q.detalhe2Campo] ?? ""}
                  onChange={(e) => setCampo(q.detalhe2Campo as SaudeCampoKey, e.target.value)}
                />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
