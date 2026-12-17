// Selo que deixa NÍTIDO que o lead é indicação, com o nome de quem indicou (17/12/2026).
export default function SeloIndicacao({ por }: { por?: string | null }) {
  if (!por) return null;
  return (
    <span title={`Indicação de ${por}`} className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[12px] font-bold max-w-full min-w-0"
      style={{ background: "#6D28D9", color: "#fff" }}>
      <span aria-hidden>🤝</span><span className="truncate">Indicação de {por}</span>
    </span>
  );
}
