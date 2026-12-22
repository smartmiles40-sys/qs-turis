// Marca Agente Pro Enterprise (22/12/2026): o QS passou a se chamar
// Agente Pro Enterprise. Logo oficial do Agente Pro com "ENTERPRISE" embaixo.
// Arquivos em public/marca. O Portal do Viajante continua com a marca STFV.

export const NOME_SISTEMA = "Agente Pro Enterprise";

/** O "A" do Agente Pro (degradê índigo → verde), fundo transparente. */
export function SimboloAP({ tam = 28, className = "" }: { tam?: number; className?: string }) {
  return <img src="/marca/agentepro-simbolo.png" alt="Agente Pro" width={tam} height={tam} className={className} style={{ width: tam, height: tam, objectFit: "contain", display: "block" }} />;
}

/** Logo completo (símbolo + agentepro + ENTERPRISE). Troca sozinho no modo noite. */
export function LogoEnterprise({ largura = 200 }: { largura?: number }) {
  return (
    <span style={{ display: "inline-block", width: largura }}>
      <img src="/marca/agentepro-enterprise-preto.png" alt={NOME_SISTEMA} className="ap-logo--claro" style={{ width: "100%", height: "auto" }} />
      <img src="/marca/agentepro-enterprise-branco.png" alt={NOME_SISTEMA} className="ap-logo--escuro" style={{ width: "100%", height: "auto" }} />
    </span>
  );
}
