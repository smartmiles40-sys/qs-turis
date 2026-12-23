// src/rh/RhApp.tsx
// -----------------------------------------------------------------------------
// RH (#rh) — 22/12/2026. Área nova, em estruturação. A página mostra as frentes
// que vamos desenhar juntos; nenhuma tem tela ainda e nada aqui lê ou grava dado.
// -----------------------------------------------------------------------------
import { SimboloAP } from "@/components/ui/Marca";
import { voltarDoRh } from "./entrada";

const FRENTES: { nome: string; texto: string }[] = [
  { nome: "Recrutamento e seleção", texto: "Vagas abertas, candidatos e etapas até a contratação." },
  { nome: "Admissão", texto: "Documentos, contrato e o primeiro dia de quem entra." },
  { nome: "Integração e treinamento", texto: "O que cada pessoa precisa aprender na primeira semana e depois." },
  { nome: "Desempenho", texto: "Metas, avaliações e conversas de acompanhamento." },
  { nome: "Férias e ausências", texto: "Pedidos, aprovações e o calendário do time." },
  { nome: "Desligamento", texto: "O passo a passo de saída, sem esquecer acesso nem documento." },
];

export default function RhApp() {
  return (
    <div style={{ minHeight: "100vh", background: "var(--bg)", color: "var(--text)" }}>
      <div style={{ maxWidth: 980, margin: "0 auto", padding: "28px 24px 48px" }}>
        <button type="button" onClick={voltarDoRh} style={{ fontSize: 13, color: "var(--muted)", marginBottom: 18 }}>← Voltar ao Agente Pro</button>
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <span style={{ width: 48, height: 48, borderRadius: 14, background: "#DB2777", color: "#fff", display: "inline-flex", alignItems: "center", justifyContent: "center", fontWeight: 800, fontSize: 17 }}>RH</span>
          <div>
            <h1 style={{ fontSize: 24, fontWeight: 700, lineHeight: 1.15 }}>Recursos Humanos</h1>
            <p style={{ fontSize: 13.5, color: "var(--muted)" }}>Área em estruturação. Aqui vai ficar todo o processo de pessoas da empresa.</p>
          </div>
          <span style={{ marginLeft: "auto", opacity: .9 }}><SimboloAP tam={30} /></span>
        </div>

        <div style={{ marginTop: 22, padding: "12px 14px", borderRadius: 12, background: "var(--surface-2)", border: "1px solid var(--border)", fontSize: 13.5, color: "var(--muted)" }}>
          <b style={{ color: "var(--text)" }}>Em construção.</b> Estas são as frentes que vamos desenhar juntos, uma de cada vez. Nenhuma tem tela ainda.
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))", gap: 12, marginTop: 16 }}>
          {FRENTES.map((x, i) => (
            <div key={x.nome} style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 14, padding: 16 }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                <span style={{ fontSize: 12, fontWeight: 700, color: "var(--subtle)" }}>{String(i + 1).padStart(2, "0")}</span>
                <span style={{ fontSize: 11, fontWeight: 600, padding: "2px 8px", borderRadius: 999, background: "var(--surface-2)", color: "var(--muted)" }}>A estruturar</span>
              </div>
              <h2 style={{ fontSize: 15.5, fontWeight: 700, marginTop: 8 }}>{x.nome}</h2>
              <p style={{ fontSize: 13, color: "var(--muted)", marginTop: 4, lineHeight: 1.4 }}>{x.texto}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
