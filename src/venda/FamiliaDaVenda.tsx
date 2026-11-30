// src/venda/FamiliaDaVenda.tsx
// -----------------------------------------------------------------------------
// "QUEM VAI" — a BASE COMUM do cartão (0351 → 12/11/2026).
//   Bruno 12/11: "tem muita coisa escondida… quero deixar tudo na cara do pessoal"
//   e "tudo independente… realmente fácil fazer qualquer alteração… facilitar o
//   preenchimento dos setores".
//   → Cada pessoa da venda aparece ABERTA, com a ficha única dela (rel_clientes)
//     editável ali mesmo: nome, nascimento, CPF, PASSAPORTE + validade, e-mail,
//     telefone (o titular também com endereço, que vai pro contrato). O que falta
//     fica em vermelho. Salvar grava na ficha única → vale pro contrato, pro
//     Operacional, pro Financeiro e pro Relacionamento (ninguém copia dado).
//   → Viagem internacional (0362): passaporte e validade contam como falta.
//   → Entrar/sair alguém e o vínculo: "Adicionar ou tirar pessoas" (EditarQuemVai →
//     venda_familia_salvar → card filho no Bitrix).
// Sem venda ainda: o titular aparece pela ficha do lead (CadastroDoLead).
// Lê venda_familia (0351/0358/0362).
// -----------------------------------------------------------------------------
import { useEffect, useState, type ReactNode } from "react";
import EditarQuemVai from "./EditarQuemVai";
import { Aviso, Botao, Etiqueta } from "@/rel/ui";
import { brl, dataBr } from "@/closer/lib";
import CadastroPessoa from "@/clientes/cadastro/CadastroPessoa";
import CadastroDoLead from "@/clientes/cadastro/CadastroDoLead";
import { familiaDoNegocio } from "./familia";
import {
  ativas, faltasDaPessoa, resumoFamilia, rotuloVinculo, situacaoBitrix, situacaoContrato, valorDoTitular,
  type FamiliaDaVenda as Familia, type PessoaFamilia,
} from "./familiaRegras";

export default function FamiliaDaVenda({ negocioId, leadId, versao = 0, nomeTitular = "", podeEditar = false, onMudou, onDadosMudaram }: {
  negocioId: string;
  /** Lead do cartão: sem venda ainda, o titular aparece pela ficha do lead. */
  leadId?: string | null;
  /** Muda depois de salvar a venda → relê. */
  versao?: number;
  /** Nome do cliente do cartão (o titular). */
  nomeTitular?: string;
  /** Cartão aberto (não perdido/cancelado/consolidado): entra/sai gente. */
  podeEditar?: boolean;
  /** Depois de salvar quem vai: a mensagem pro aviso do cartão. */
  onMudou?: (r: { tom: "ok" | "aviso"; t: string }) => void;
  /** Alguém salvou dados de uma pessoa (contrato e afins relêem). */
  onDadosMudaram?: () => void;
}) {
  const [f, setF] = useState<Familia | null | undefined>(undefined);
  const [erro, setErro] = useState<string | null>(null);
  const [editando, setEditando] = useState(false);
  const [rel, setRel] = useState(0);
  useEffect(() => {
    let vivo = true;
    familiaDoNegocio(negocioId).then((x) => vivo && setF(x)).catch((e) => { if (vivo) { setErro((e as Error).message); setF(null); } });
    return () => { vivo = false; };
  }, [negocioId, versao, rel]);

  const editor = editando && (
    <EditarQuemVai negocioId={negocioId} titular={nomeTitular} pessoas={f?.pessoas ?? []} onFechar={() => setEditando(false)}
      onSalvo={(r) => { setEditando(false); setRel((n) => n + 1); onMudou?.(r); }} />
  );
  const cabecalho = (extra?: ReactNode) => (
    <div className="flex flex-wrap items-center gap-2 mb-1">
      <h2 className="text-[15px] font-bold flex-1" style={{ color: "var(--ink)" }}>👨‍👩‍👧 Quem vai — dados de todos</h2>
      {extra}
      {podeEditar && <Botao variante="secundario" onClick={() => setEditando(true)}>Adicionar ou tirar pessoas</Botao>}
    </div>
  );
  const explica = (
    <p className="text-[12.5px] mb-3" style={{ color: "var(--ink2)" }}>
      Preencha aqui <b>uma vez</b>: vale pro contrato, pro Operacional, pro Financeiro e pro Relacionamento. O que está em vermelho falta.
    </p>
  );

  if (f === undefined) return null;
  if (erro) return <section className="rel-card p-4"><Aviso tom="erro">Quem vai: {erro}</Aviso></section>;
  if (!f) {
    // Sem venda ainda: o titular pela ficha do lead; o closer já pode dizer quem vai junto.
    return (
      <section className="rel-card p-4">
        {cabecalho()}
        {explica}
        {leadId && (
          <div className="rounded-xl p-3" style={{ border: "1px solid var(--line)" }}>
            <div className="flex flex-wrap items-center gap-2 mb-2">
              <span className="text-[14px] font-bold flex-1" style={{ color: "var(--ink)" }}>{nomeTitular || "Cliente"}</span>
              <Etiqueta tom="rel">Titular</Etiqueta>
            </div>
            <CadastroDoLead leadId={leadId} modo="inline" secoes={["dados", "endereco"]} onMudou={onDadosMudaram} />
          </div>
        )}
        {podeEditar && (
          <p className="text-[12.5px] mt-2" style={{ color: "var(--ink3)" }}>
            Vai mais alguém (cônjuge, filhos, amigos)? "Adicionar ou tirar pessoas" — cada um ganha o card dele no Bitrix, ligado a este.
          </p>
        )}
        {editor}
      </section>
    );
  }

  const pessoas = ativas(f.pessoas);
  const saiu = f.pessoas.filter((p) => p.removida_em);
  const r = resumoFamilia(f);
  const titular = valorDoTitular(f);
  const internacional = !!f.internacional;
  return (
    <section className="rel-card p-4">
      {cabecalho(<>
        {pessoas.length > 1 && <Etiqueta>{r.texto}</Etiqueta>}
        {internacional && <Etiqueta tom="aviso">Viagem internacional: passaporte obrigatório</Etiqueta>}
        {r.menores > 0 && <Etiqueta tom="aviso">{r.menores} menor{r.menores > 1 ? "es" : ""}</Etiqueta>}
        {r.incompletas > 0
          ? <Etiqueta tom="erro">{r.incompletas} com dado faltando</Etiqueta>
          : <Etiqueta tom="rel">Todos completos</Etiqueta>}
      </>)}
      {explica}
      <ul className="space-y-3">
        {pessoas.map((p) => (
          <PessoaAberta key={p.id} p={p} internacional={internacional} dataViagem={f.data_ref}
            valor={p.comprador ? titular ?? f.valor_total : p.valor}
            onSalvou={() => { setRel((n) => n + 1); onDadosMudaram?.(); }} />
        ))}
      </ul>
      {pessoas.length > 1 && titular != null && (
        <p className="text-[12px] mt-2" style={{ color: "var(--ink3)" }}>
          No Bitrix cada pessoa é um card com o próprio valor: o do cliente (pai) fica com {brl(titular)} e os filhos somam {brl(Number(f.valor_total ?? 0) - titular)} — total {brl(f.valor_total)}.
        </p>
      )}
      {saiu.length > 0 && (
        <div className="mt-3 pt-2 border-t" style={{ borderColor: "var(--line)" }}>
          <p className="text-[12px] font-semibold" style={{ color: "var(--ink2)" }}>Saíram da venda</p>
          {saiu.map((p) => {
            const b = situacaoBitrix(p);
            return (
              <p key={p.id} className="text-[12px] flex flex-wrap gap-2 items-center" style={{ color: "var(--ink3)" }}>
                <span className="line-through">{p.nome}</span> em {dataBr(p.removida_em)}
                {p.bitrix_deal_id && <Etiqueta tom={b.tom}>{b.t}</Etiqueta>}
              </p>
            );
          })}
        </div>
      )}
      {editor}
    </section>
  );
}

/** Uma pessoa da venda, aberta: quem é (vínculo, menor, valor, Bitrix, contrato) + a ficha dela editável. */
function PessoaAberta({ p, internacional, dataViagem, valor, onSalvou }: {
  p: PessoaFamilia; internacional: boolean; dataViagem: string | null; valor: number | null; onSalvou: () => void;
}) {
  const faltas = faltasDaPessoa(p, internacional);
  const b = situacaoBitrix(p);
  return (
    <li className="rounded-xl p-3" style={{ border: `1px solid ${faltas.length ? "var(--err-ink)" : p.menor ? "var(--aviso, #d97706)" : "var(--line)"}` }}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[14px] font-bold flex-1 min-w-[160px]" style={{ color: "var(--ink)" }}>{p.nome ?? "Sem nome"}</span>
        <Etiqueta tom={p.comprador ? "rel" : "neutro"}>{rotuloVinculo(p)}</Etiqueta>
        {p.menor && <Etiqueta tom="aviso">Menor{p.idade != null ? ` · ${p.idade} anos` : ""}</Etiqueta>}
        {p.idade != null && !p.menor && <span className="text-[12px]" style={{ color: "var(--ink3)" }}>{p.idade} anos</span>}
        <span className="text-[13px] font-semibold" style={{ color: "var(--ink)" }}>{valor != null ? brl(valor) : "valor no titular"}</span>
      </div>
      <p className="text-[12px] mt-1 flex flex-wrap gap-2 items-center" style={{ color: "var(--ink3)" }}>
        <Etiqueta tom={b.tom}>{b.t}</Etiqueta>
        <span>Contrato: {situacaoContrato(p)}</span>
        {p.aereo_incluso != null && <span>{p.aereo_incluso ? "com aéreo" : "sem aéreo"}</span>}
        {p.bitrix_status === "erro" && p.bitrix_erro && <span style={{ color: "var(--err-ink)" }}>{p.bitrix_erro}</span>}
      </p>
      {faltas.length > 0 && (
        <p className="text-[12.5px] mt-1" style={{ color: "var(--err-ink)", fontWeight: 600 }}>Falta: {faltas.join(", ")}</p>
      )}
      <div className="mt-2">
        <CadastroPessoa clienteId={p.cliente_id} secoes={p.comprador ? ["dados", "endereco"] : ["dados"]} embutido dataViagem={dataViagem}
          onMudou={onSalvou} />
      </div>
    </li>
  );
}
