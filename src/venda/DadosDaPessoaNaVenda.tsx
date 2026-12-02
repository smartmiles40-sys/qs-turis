// src/venda/DadosDaPessoaNaVenda.tsx
// -----------------------------------------------------------------------------
// Quem comprou — o mínimo pra achar (ou criar) a ficha única do cliente.
// O banco procura por CPF → telefone → e-mail antes de criar (venda_cliente_resolver,
// 0214) e só COMPLETA o que a ficha não tem: nunca sobrescreve.
//
// Ficha já conhecida (veio da ficha/viagem/oportunidade): mostra o CadastroPessoa
// (0213) pra completar ali mesmo passaporte, validade, endereço e quem viaja junto.
// Pessoa nova: o formulário curto abaixo; a ficha nasce no venda_subir.
//
// "Pedir só o que falta" (Bruno 09/11): o que já está no lead ou na ficha única
// (CPF, nascimento…) chega PREENCHIDO e editável — `daFicha` diz quais campos
// vieram da ficha, pra tela avisar e não pedir de novo.
//
// 02/12 (Bruno): "o que aparece no contrato tem que aparecer no registrar venda". O que o
// closer corrigiu no contrato já chega nos campos acima (SubirVenda: pessoaComContrato) e
// aqui aparece de onde veio; RG e endereço (que a venda não tem campo) aparecem só pra ver —
// ao salvar a venda eles vão pra ficha do cliente, se ela ainda não tiver.
// 02/12 (Bruno): busca na hora no QS e no Bitrix (BuscaPessoa) — escolheu, preenche.
// Do QS, a venda usa aquela ficha (id); do Bitrix, a ficha nasce já ligada ao contato
// (extras.bitrix_contato_id → venda_cliente_resolver, 0445) e RG/endereço vão junto.
// -----------------------------------------------------------------------------
import { Campo, Entrada } from "@/rel/ui";
import type { PessoaVenda } from "./api";
import CadastroPessoa from "@/clientes/cadastro/CadastroPessoa";
import BuscaPessoa, { OrigemDaPessoa } from "./BuscaPessoa";
import { camposDaSugestao, extrasDaSugestao } from "./buscaPessoaRegras";

const ROTULO: Record<string, string> = {
  telefone: "WhatsApp", email: "e-mail", cpf: "CPF", nascimento: "nascimento", passaporte: "passaporte", passaporte_validade: "validade do passaporte",
};
/** 30/11: o que falta fica com a borda vermelha (o que já veio da ficha/pasta não se pede de novo). */
const VERMELHO = { borderColor: "var(--err-ink)" } as const;

export default function DadosDaPessoaNaVenda({ pessoa, onMudar, travada, daFicha = [], internacional = false, doContrato = null }: {
  pessoa: PessoaVenda;
  onMudar: (p: PessoaVenda) => void;
  /** A ficha já existe (veio da ficha/viagem): só mostra. */
  travada?: boolean;
  /** Campos que vieram preenchidos da ficha única do cliente. */
  daFicha?: string[];
  /** 30/11: viagem internacional → passaporte + validade obrigatórios pra consolidar. */
  internacional?: boolean;
  /** 02/12: o que veio do contrato enviado (campos trocados + RG/endereço, só pra ver). */
  doContrato?: { rg: string; endereco: string; mudou: string[] } | null;
}) {
  const set = (k: keyof PessoaVenda) => (e: React.ChangeEvent<HTMLInputElement>) => onMudar({ ...pessoa, [k]: e.target.value });
  const vazio = (k: keyof PessoaVenda) => !String(pessoa[k] ?? "").trim();
  const semContato = vazio("telefone") && vazio("email");
  const falta = [
    ...(semContato ? ["telefone"] : []),
    ...(["cpf", "nascimento"] as const).filter(vazio),
    ...(internacional ? (["passaporte", "passaporte_validade"] as const).filter(vazio) : []),
  ];
  const marca = (k: keyof PessoaVenda) => (falta.includes(k) || (k === "email" && semContato) ? VERMELHO : undefined);
  const dica = (k: keyof PessoaVenda, normal: string) => (doContrato?.mudou.includes(k) ? "Veio do contrato enviado. Confira."
    : daFicha.includes(k) ? "Veio da ficha do cliente. Confira." : normal);
  const extrasDoContrato = doContrato && (doContrato.rg || doContrato.endereco) ? (
    <p className="sm:col-span-2 text-[12.5px] rounded-lg px-3 py-2" style={{ background: "var(--rel-soft)", color: "var(--ink2)" }}>
      <b>Também no contrato:</b>{doContrato.rg ? <> RG <b>{doContrato.rg}</b></> : null}{doContrato.rg && doContrato.endereco ? " ·" : ""}
      {doContrato.endereco ? <> Endereço <b>{doContrato.endereco}</b></> : null}. Ao salvar a venda, isso vai pra ficha do cliente (se ela ainda não tiver).
    </p>
  ) : null;
  if (travada && pessoa.id) return <CadastroPessoa clienteId={pessoa.id} />;
  if (travada) {
    return (
      <div className="rel-card p-4">
        <p className="text-[14px] font-bold" style={{ color: "var(--ink)" }}>{pessoa.nome}</p>
        <p className="text-[12.5px]" style={{ color: "var(--ink3)" }}>
          {[pessoa.telefone, pessoa.email].filter(Boolean).join(" · ") || "Ficha do cliente já cadastrada"}
        </p>
      </div>
    );
  }
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
      {daFicha.length > 0 && (
        <p className="sm:col-span-2 text-[12.5px] rounded-lg px-3 py-2" style={{ background: "var(--rel-soft)", color: "var(--ink2)" }}>
          Já trouxe da ficha do cliente: <b>{daFicha.map((k) => ROTULO[k] ?? k).join(", ")}</b>.
          {falta.length ? <> Falta só: {falta.map((k) => ROTULO[k]).join(", ")} (em vermelho; dá pra salvar sem, consolidar não).</> : " Está tudo aqui — só conferir."}
        </p>
      )}
      {extrasDoContrato}
      <BuscaPessoa rotulo="Quem comprou já é cliente? Procure no QS e no Bitrix"
        onEscolher={(s) => onMudar({ ...pessoa, ...camposDaSugestao(s), id: s.origem === "qs" ? s.cliente_id : null, extras: extrasDaSugestao(s) })} />
      {pessoa.extras?.bitrix_contato_id && (
        <div className="sm:col-span-2"><OrigemDaPessoa bitrixContatoId={pessoa.extras.bitrix_contato_id} /></div>
      )}
      <div className="sm:col-span-2">
        <Campo rotulo="Nome completo *" dica={doContrato?.mudou.includes("nome") ? "Veio do contrato enviado (como no documento). Confira." : "Como no documento — é o nome que vai pra expedição e pro voucher."}>
          <Entrada value={pessoa.nome} onChange={set("nome")} autoComplete="off" />
        </Campo>
      </div>
      <Campo rotulo="WhatsApp" dica={dica("telefone", "Com DDD. Ajuda a achar a ficha que já existe.")}>
        <Entrada inputMode="tel" value={pessoa.telefone} onChange={set("telefone")} placeholder="(11) 99999-9999" style={marca("telefone")} />
      </Campo>
      <Campo rotulo="E-mail" dica={doContrato?.mudou.includes("email") ? "Veio do contrato enviado. Confira." : daFicha.includes("email") ? "Veio da ficha do cliente. Confira." : undefined}>
        <Entrada type="email" value={pessoa.email} onChange={set("email")} style={marca("email")} />
      </Campo>
      <Campo rotulo="CPF" dica={dica("cpf", "Pode subir sem, mas a venda só fecha (consolida) com CPF.")}>
        <Entrada inputMode="numeric" value={pessoa.cpf} onChange={set("cpf")} placeholder="000.000.000-00" style={marca("cpf")} />
      </Campo>
      <Campo rotulo="Nascimento" dica={dica("nascimento", "Pode subir sem, mas a venda só fecha (consolida) com nascimento.")}>
        <Entrada type="date" value={pessoa.nascimento} onChange={set("nascimento")} style={marca("nascimento")} />
      </Campo>
      <Campo rotulo={`Passaporte${internacional ? " *" : ""}`}
        dica={dica("passaporte", internacional ? "Viagem internacional: a venda só fecha com passaporte." : "Só pra viagem internacional.")}>
        <Entrada value={pessoa.passaporte} onChange={set("passaporte")} autoComplete="off" style={marca("passaporte")} />
      </Campo>
      <Campo rotulo={`Validade do passaporte${internacional ? " *" : ""}`} dica={dica("passaporte_validade", "Como está no passaporte.")}>
        <Entrada type="date" value={pessoa.passaporte_validade} onChange={set("passaporte_validade")} style={marca("passaporte_validade")} />
      </Campo>
    </div>
  );
}
