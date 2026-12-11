// Aba "Histórico" da expedição (11/12, Bruno: "temos o log de quem fez as alterações dentro
// das expedições?"). Quem mexeu, quando, em quê e o que mudou (de → para), em páginas de 50
// direto do banco (exp_historico, 0524). Filtros: assunto e pessoa.
// Cobre: expedição, passageiros, documentos, Rooming (quartos + quem está em cada quarto),
// voos, avisos, informações, passeios, checklist e custos. Dado de saúde só aparece pra quem
// pode ver saúde. Antes de 11/12 quem mexia pelo QS ficava sem nome ("sem nome registrado").
import { useCallback, useEffect, useState } from "react";
import { Botao } from "@/rel/ui";
import { supabase, traduzirErro } from "../../lib/banco";
import { Carregando, useAoVivo } from "../../ui";
import type { PropsAba } from "../ExpedicaoDetalhe";

interface Mudanca { campo: string; de: unknown; para: unknown }
interface Linha { id: string; em: string; assunto: string; acao: string; alvo: string; quem: string | null; mudancas: Mudanca[] | null; total: number }

const POR_PAGINA = 50;
const ASSUNTOS = ["Expedição", "Passageiro", "Documentos", "Rooming", "Voos", "Avisos", "Informações", "Passeios", "Checklist", "Custos"];
const SEM_NOME = "-";

/** Nome do campo como o time fala. O que não está aqui vira "nome com espaço". */
const CAMPOS: Record<string, string> = {
  nome: "Nome", nome_completo: "Nome", expedicao_id: "Expedição", cpf: "CPF", passaporte: "Passaporte",
  data_nascimento: "Nascimento", validade_passaporte: "Validade do passaporte", email: "E-mail", telefone: "Telefone",
  status_reserva: "Situação da reserva", quarto_id: "Quarto", quarto_desejado: "Quarto desejado", observacoes: "Observações",
  status: "Situação", tipo: "Tipo", numero: "Número", hotel_cidade: "Hotel/cidade", check_in: "Check-in", check_out: "Check-out",
  trecho: "Trecho", companhia: "Companhia", numero_voo: "Nº do voo", origem: "Origem", destino: "Destino", partida: "Partida",
  chegada: "Chegada", localizador: "Localizador", titulo: "Título", conteudo: "Texto", data: "Data", horario: "Horário",
  local: "Local", incluso: "Incluso", tarefa: "Tarefa", prazo: "Prazo", responsavel_id: "Responsável", prioridade: "Prioridade",
  data_embarque: "Embarque", data_retorno: "Retorno", vagas: "Vagas", valor_contratado_brl: "Valor contratado",
  valor_pago_brl: "Valor pago", saldo_brl: "Saldo", status_financeiro: "Situação financeira", contrato_assinado: "Contrato assinado",
  checkin_online_feito: "Check-in online feito", descricao: "Descrição", validade: "Validade", arquivo_id: "Arquivo",
  passaporte_arquivo_id: "Arquivo do passaporte", foto_arquivo_id: "Foto", liberado_expedamigo: "Liberado no app",
  saude: "Saúde", condicoes_medicas: "Condições médicas", restricoes_alimentares: "Restrições alimentares",
  perfil_viajante: "Perfil do viajante", sexo: "Sexo", bitrix_stage_id: "Etapa no Bitrix",
};
const rotuloCampo = (c: string) => CAMPOS[c] ?? (c.charAt(0).toUpperCase() + c.slice(1)).replace(/_/g, " ");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATA = /^\d{4}-\d{2}-\d{2}$/;
const DATA_HORA = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

function valorTexto(v: unknown): string {
  if (v === null || v === undefined || v === "") return "vazio";
  if (typeof v === "boolean") return v ? "Sim" : "Não";
  if (typeof v === "number") return v.toLocaleString("pt-BR");
  if (typeof v === "string") {
    if (UUID.test(v)) return "(outro registro)";
    if (DATA.test(v)) return v.split("-").reverse().join("/");
    if (DATA_HORA.test(v)) { const d = new Date(v); if (!Number.isNaN(d.getTime())) return d.toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }); }
    return v.length > 140 ? `${v.slice(0, 140)}…` : v;
  }
  return "(alterado)";
}

const quando = (iso: string) => new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
const VERBO: Record<string, string> = { insert: "criou", update: "alterou", delete: "apagou" };

export default function AbaHistorico({ exp }: PropsAba) {
  const [assunto, setAssunto] = useState("");
  const [quem, setQuem] = useState("");
  const [pagina, setPagina] = useState(0);
  const [linhas, setLinhas] = useState<Linha[] | null>(null);
  const [pessoas, setPessoas] = useState<{ quem: string | null; qtd: number }[]>([]);
  const [erro, setErro] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(false);

  const carregar = useCallback(async () => {
    setCarregando(true);
    const { data, error } = await supabase.rpc("exp_historico", {
      p_expedicao: exp.id, p_assunto: assunto || null, p_quem: quem || null, p_limite: POR_PAGINA, p_offset: pagina * POR_PAGINA,
    });
    setCarregando(false);
    if (error) { setErro(/exp_historico/.test(error.message) ? "Falta aplicar a 0524 no banco." : traduzirErro(error.message)); return; }
    setErro(null);
    setLinhas((data ?? []) as Linha[]);
  }, [exp.id, assunto, quem, pagina]);
  useEffect(() => { void carregar(); }, [carregar]);

  useEffect(() => {
    void supabase.rpc("exp_historico_pessoas", { p_expedicao: exp.id }).then(({ data }) => setPessoas((data ?? []) as { quem: string | null; qtd: number }[]));
  }, [exp.id]);

  // Mudou algo na expedição enquanto a aba está aberta: a 1ª página se atualiza sozinha.
  useAoVivo([{ tabela: "expedicoes", filtro: `id=eq.${exp.id}` }, { tabela: "passageiros", filtro: `expedicao_id=eq.${exp.id}` },
    { tabela: "quartos", filtro: `expedicao_id=eq.${exp.id}` }], () => { if (pagina === 0) void carregar(); }, 1500);

  const total = linhas?.[0]?.total ?? 0;
  const paginas = Math.max(1, Math.ceil(total / POR_PAGINA));
  const sel = "rounded-md px-2 py-1.5 text-[13px]";
  const estiloSel = { background: "var(--card)", border: "1px solid var(--line)", color: "var(--ink)" };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <select className={sel} style={estiloSel} value={assunto} aria-label="Assunto" onChange={(e) => { setAssunto(e.target.value); setPagina(0); }}>
          <option value="">Todos os assuntos</option>
          {ASSUNTOS.map((a) => <option key={a} value={a}>{a}</option>)}
        </select>
        <select className={sel} style={estiloSel} value={quem} aria-label="Pessoa" onChange={(e) => { setQuem(e.target.value); setPagina(0); }}>
          <option value="">Todas as pessoas</option>
          {pessoas.map((p) => (
            <option key={p.quem ?? SEM_NOME} value={p.quem ?? SEM_NOME}>{p.quem ?? "Sem nome registrado"} ({p.qtd})</option>
          ))}
        </select>
        <span className="text-[12px]" style={{ color: "var(--ink2)" }}>
          {total.toLocaleString("pt-BR")} alteraç{total === 1 ? "ão" : "ões"}
        </span>
      </div>
      <p className="text-[12px]" style={{ color: "var(--ink3, var(--ink2))" }}>
        Desde 11/12/2026 toda alteração grava quem fez. Antes disso, quem mexia pelo QS aparece como "sem nome registrado".
      </p>

      {erro && <p className="py-6 text-center text-[13px]" style={{ color: "var(--err-ink)" }}>{erro}</p>}
      {!erro && !linhas && <Carregando />}
      {!erro && linhas && linhas.length === 0 && (
        <p className="py-10 text-center text-[13px]" style={{ color: "var(--ink2)" }}>Nenhuma alteração registrada{assunto || quem ? " com esse filtro" : ""}.</p>
      )}

      {!erro && linhas && linhas.length > 0 && (
        <ol className="divide-y rounded-lg" style={{ border: "1px solid var(--line)", background: "var(--card)", opacity: carregando ? 0.6 : 1 }}>
          {linhas.map((l) => (
            <li key={l.id} className="px-3 py-2.5" style={{ borderColor: "var(--line)" }}>
              <div className="flex flex-wrap items-baseline gap-x-2 text-[13px]">
                <span className="tabular-nums" style={{ color: "var(--ink2)" }}>{quando(l.em)}</span>
                <b style={{ color: l.quem ? "var(--ink)" : "var(--ink2)" }}>{l.quem ?? "Sem nome registrado"}</b>
                <span style={{ color: "var(--ink2)" }}>{VERBO[l.acao] ?? l.acao}</span>
                <span className="rounded px-1.5 text-[11px]" style={{ background: "var(--bg2, var(--line))", color: "var(--ink2)" }}>{l.assunto}</span>
                <span style={{ color: "var(--ink)" }}>{l.alvo}</span>
              </div>
              {l.mudancas && l.mudancas.length > 0 && (
                <ul className="mt-1 space-y-0.5 pl-1 text-[12px]">
                  {l.mudancas.map((m) => (
                    <li key={m.campo} style={{ color: "var(--ink2)" }}>
                      <span style={{ color: "var(--ink)" }}>{rotuloCampo(m.campo)}:</span>{" "}
                      <s>{valorTexto(m.de)}</s> → <span style={{ color: "var(--ink)" }}>{valorTexto(m.para)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ol>
      )}

      {total > POR_PAGINA && (
        <div className="flex items-center justify-center gap-3 text-[13px]">
          <Botao disabled={carregando || pagina === 0} onClick={() => setPagina((p) => p - 1)}>‹ Anterior</Botao>
          <span style={{ color: "var(--ink2)" }}>Página {pagina + 1} de {paginas}</span>
          <Botao disabled={carregando || pagina + 1 >= paginas} onClick={() => setPagina((p) => p + 1)}>Próxima ›</Botao>
        </div>
      )}
    </div>
  );
}
