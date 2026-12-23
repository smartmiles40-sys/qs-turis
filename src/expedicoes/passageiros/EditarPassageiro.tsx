// src/expedicoes/passageiros/EditarPassageiro.tsx
// Gaveta do passageiro (app antigo: EditarPassageiroDrawer.tsx). Abas —
// Passageiro | Prontidão | Saúde — com UM formulário (Saúde salva no mesmo botão),
// e Cliente: a ficha do Relacionamento da pessoa (cadastro único, 0172/0173).
// Salvar chama exp_atualizar_passageiro: os dados PESSOAIS vão pra todas as
// reservas da pessoa. Embaixo: documentos (passaporte + Drive do pax), quarto e
// acompanhante, perfil, passeios/extensões, Portal do Viajante, mudar de
// expedição e remover desta expedição.
// 10/12 (Bruno: "só 1 tipo de perfil dentro de expedições"): esta gaveta é o PERFIL
// ÚNICO. Abre sempre por PerfilViajante.tsx (que carrega o que falta). Ganhou o que
// só a página completa (PerfilPax) e o Clube (PessoaGaveta) tinham: pedir a outro
// setor, acesso ao app, aba Expedições (troca de reserva aqui mesmo) e excluir da base.
import { useMemo, useState } from "react";
import { Botao, Campo, Entrada } from "@/rel/ui";
import { Abas, BotaoExcluir, Gaveta } from "../ui";
import { useExp } from "../contexto";
import Drive from "../drive/Drive";
import { PASTAS_PAX } from "./pecas";
import { STATUS_RESERVA, TIPO_PASSAGEIRO } from "../lib/constants";
import { aniversarioNaViagem, formatDate, mascaraTelefone } from "../lib/utils";
import { mascaraCpf } from "../lib/cpf";
import type { ResultadoProntidao } from "../lib/prontidao/regras";
import type { ExpedicaoRow, PassageiroRow, SaudePassageiro, StatusReserva, TipoPassageiro } from "../lib/database";
import type { DadosAba } from "./dados";
import { atualizarPassageiro, espalharVacina, removerPassageiro, salvarAereoProprio } from "./dados";
import { ProntidaoConteudo } from "./Prontidao";
import SaudeCampos from "./SaudeCampos";
import { Bloco, LiberarExpedAmigo, MudarExpedicao, PassaporteAnexo, PasseiosEExtensoes, PerfilConexoes, QuartoAcompanhante } from "./blocos";
import { Ponto, SeloFidelidade } from "./pecas";
import BlocoFichaCliente from "@/clientes/BlocoFichaCliente";
import { BlocoValoresPax } from "../valores/PainelValores";
import CancelarVendaModal from "@/cancelamento/CancelarVendaModal";
import ExtrairDadosClaude from "../extrair/ExtrairDadosClaude";
import AcessoAppDoPassageiro from "../acessoApp/AcessoAppDoPassageiro";
import { useQsAuth } from "@/contexts/QsAuthContext";
import { BotaoPedirOutroSetor } from "@/solicitacoes/PedirOutroSetor";
import { SETORES as SETORES_CENTRAL } from "@/solicitacoes/lib";
import { ListaExpedicoes } from "../paginas/_globais/PessoaGaveta";
import { excluirPessoa } from "../paginas/_globais/pessoaAcoes";
import type { PessoaAgregada } from "../lib/pessoas";

const CAMPOS_TEXTO = [
  "nome_completo", "cpf", "telefone", "passaporte", "validade_passaporte", "data_nascimento", "email", "observacoes",
  "endereco_cep", "endereco_rua", "endereco_numero", "endereco_complemento", "endereco_bairro", "endereco_cidade", "endereco_estado",
  "contato_emergencia_nome", "contato_emergencia_fone", "contato_emergencia_vinculo",
] as const;
type CampoTexto = (typeof CAMPOS_TEXTO)[number];
type Form = Record<CampoTexto, string> & { tipo: TipoPassageiro; status_reserva: StatusReserva; saude: SaudePassageiro };

function formDe(p: PassageiroRow): Form {
  const f = {} as Form;
  for (const c of CAMPOS_TEXTO) f[c] = ((p[c] as string | null) ?? "").slice(0, c === "validade_passaporte" || c === "data_nascimento" ? 10 : undefined);
  f.tipo = p.tipo; f.status_reserva = p.status_reserva; f.saude = { ...(p.saude ?? {}) };
  return f;
}

export type AbaPerfil = "dados" | "prontidao" | "saude" | "expedicoes" | "cliente";

type Props = {
  exp: ExpedicaoRow; pax: PassageiroRow; dados: DadosAba; resultado?: ResultadoProntidao; posicao?: number;
  abaInicial?: AbaPerfil;
  /** A pessoa na base (todas as reservas dela) — liga a aba Expedições. */
  pessoa?: PessoaAgregada | null;
  /** Abre outra reserva da mesma pessoa nesta mesma gaveta. */
  abrirReserva?: (expedicaoId: string, passageiroId: string) => void;
  onFechar: () => void; onMudou: () => void; onMovido: (novaExpId: string) => void;
};

export default function EditarPassageiro({ exp, pax, dados, resultado, posicao, abaInicial = "dados", pessoa, abrirReserva, onFechar, onMudou, onMovido }: Props) {
  const { somenteLeitura, podeDecidirInscricao, avisar, ir } = useExp();
  const [aba, setAba] = useState<AbaPerfil>(abaInicial);
  const { area } = useQsAuth();
  const podePedir = SETORES_CENTRAL.includes(area);
  const nReservas = pessoa?.expedicoes.length ?? 0;
  // Outra reserva da pessoa: abre aqui mesmo (ou navega, se quem abriu não sabe trocar).
  const abrirIda = (expId: string, paxId?: string) => {
    if (paxId && abrirReserva) abrirReserva(expId, paxId);
    else ir("expedicoes", paxId ? `${expId}/passageiros/pax/${paxId}` : `${expId}/passageiros`);
  };
  const inicial = useMemo(() => formDe(pax), [pax]);
  const [f, setF] = useState<Form>(inicial);
  const [salvando, setSalvando] = useState(false);
  const [cancelando, setCancelando] = useState(false);
  const [erros, setErros] = useState<Partial<Record<CampoTexto, string>>>({});
  const [aereoProprio, setAereoProprio] = useState(!!pax.aereo_proprio);
  const aereoMudou = aereoProprio !== !!pax.aereo_proprio;
  const sujo = JSON.stringify(f) !== JSON.stringify(inicial) || aereoMudou;
  const set = (c: CampoTexto, v: string) => setF((x) => ({ ...x, [c]: v }));
  const aniv = aniversarioNaViagem(f.data_nascimento || null, exp.data_embarque, exp.data_retorno);

  const salvar = async () => {
    const e: typeof erros = {};
    if (f.nome_completo.trim().length < 2) e.nome_completo = "Mínimo 2 caracteres";
    if (f.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim())) e.email = "Email inválido";
    setErros(e);
    if (Object.keys(e).length) { setAba("dados"); return; }
    const patch: Record<string, unknown> = {};
    for (const c of CAMPOS_TEXTO) if (f[c] !== inicial[c]) patch[c] = f[c].trim() || null;
    if (f.tipo !== inicial.tipo) patch.tipo = f.tipo;
    // Cancelar é UM processo só (0433): "Cancelado" não grava direto — salva o resto e abre a janela de cancelamento.
    const vaiCancelar = f.status_reserva === "Cancelado" && inicial.status_reserva !== "Cancelado";
    if (f.status_reserva !== inicial.status_reserva && !vaiCancelar) patch.status_reserva = f.status_reserva;
    if (JSON.stringify(f.saude) !== JSON.stringify(inicial.saude)) {
      patch.saude = Object.fromEntries(Object.entries(f.saude).filter(([, v]) => v != null && String(v).trim() !== ""));
    }
    if (vaiCancelar) {
      if (Object.keys(patch).length || aereoMudou) {
        try {
          if (Object.keys(patch).length) await atualizarPassageiro(pax.id, patch as Partial<PassageiroRow>);
          if (aereoMudou) await salvarAereoProprio(pax.id, aereoProprio);
        }
        catch (er) { avisar(er instanceof Error ? er.message : "Erro ao salvar", "erro"); return; }
      }
      setCancelando(true);
      return;
    }
    setSalvando(true);
    try {
      if (Object.keys(patch).length) await atualizarPassageiro(pax.id, patch as Partial<PassageiroRow>);
      if (aereoMudou) await salvarAereoProprio(pax.id, aereoProprio);
      const cert = f.saude.vacina_febre_amarela_arquivo_id;
      if (cert && cert !== inicial.saude.vacina_febre_amarela_arquivo_id) await espalharVacina(f.cpf || pax.cpf, cert).catch(() => 0);
      avisar("Passageiro atualizado");
      onMudou();
      onFechar();
    } catch (er) { avisar(er instanceof Error ? er.message : "Erro ao salvar", "erro"); }
    finally { setSalvando(false); }
  };

  const txt = (c: CampoTexto, rotulo: string, extra?: { tipo?: string; mascara?: (v: string) => string; placeholder?: string }) => (
    <Campo rotulo={rotulo} erro={erros[c]}>
      <Entrada type={extra?.tipo ?? "text"} value={f[c]} placeholder={extra?.placeholder} disabled={somenteLeitura}
        onChange={(e) => set(c, extra?.mascara ? extra.mascara(e.target.value) : e.target.value)} />
    </Campo>
  );

  return (
    <>
    <Gaveta aberta largura={640} onFechar={onFechar}
      titulo={pax.nome_completo}
      subtitulo={<span className="flex flex-wrap items-center gap-2">
        <SeloFidelidade posicao={posicao} />
        <span>Dados pessoais, prontidão e saúde do passageiro.</span>
        {podePedir && <BotaoPedirOutroSetor deSetor={area} alvo={{ clienteId: pax.cliente_id ?? null, sobre: pax.nome_completo }} />}
        <ExtrairDadosClaude expedicaoId={exp.id} passageiroId={pax.id}
          gatilho={(abrir) => <button className="underline" style={{ color: "var(--rel-ink)" }} onClick={abrir} title="Extrair os dados deste passageiro pra conferir na Claude">Extrair p/ Claude</button>} />
      </span>}
      rodape={<>
        <Botao onClick={onFechar}>Fechar</Botao>
        {!somenteLeitura && <Botao variante="primario" disabled={!sujo || salvando} onClick={salvar}>{salvando ? "Salvando…" : "Salvar alterações"}</Botao>}
      </>}>
      <Abas ativa={aba} onTrocar={setAba} abas={[
        { id: "dados", rotulo: "Passageiro" },
        { id: "prontidao", rotulo: "Prontidão" },
        { id: "saude", rotulo: "Saúde" },
        ...(nReservas > 0 ? [{ id: "expedicoes" as const, rotulo: `Expedições (${nReservas})` }] : []),
        { id: "cliente", rotulo: "Cliente" },
      ]} />
      {resultado && aba !== "prontidao" && aba !== "cliente" && aba !== "expedicoes" && (
        <button className="mt-2 inline-flex items-center gap-1.5 text-[12px]" style={{ color: "var(--ink2)" }} onClick={() => setAba("prontidao")}>
          <Ponto s={resultado.prontidao === "Apto" ? "ok" : resultado.prontidao === "Atenção" ? "atencao" : "bloqueio"} /> Prontidão: {resultado.prontidao}
        </button>
      )}

      <div className="mt-4">
        {aba === "dados" && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">{txt("nome_completo", "Nome completo")}</div>
              <Campo rotulo="Tipo">
                <select className="rel-input" value={f.tipo} disabled={somenteLeitura} onChange={(e) => setF((x) => ({ ...x, tipo: e.target.value as TipoPassageiro }))}>
                  {TIPO_PASSAGEIRO.map((t) => <option key={t}>{t}</option>)}
                </select>
              </Campo>
              <Campo rotulo="Status">
                <select className="rel-input" value={f.status_reserva} disabled={somenteLeitura} onChange={(e) => setF((x) => ({ ...x, status_reserva: e.target.value as StatusReserva }))}>
                  {STATUS_RESERVA.map((t) => <option key={t}>{t}</option>)}
                </select>
              </Campo>
              {txt("cpf", "CPF", { mascara: mascaraCpf, placeholder: "000.000.000-00" })}
              {txt("telefone", "Telefone", { mascara: mascaraTelefone })}
              {txt("passaporte", "Passaporte")}
              {txt("validade_passaporte", "Validade do passaporte", { tipo: "date" })}
              {txt("data_nascimento", "Data de nascimento", { tipo: "date" })}
              {txt("email", "Email", { tipo: "email" })}
            </div>
            <div className="rounded-lg px-3 py-2 text-[12.5px]" style={{ background: "var(--card2)", color: "var(--ink2)" }}>
              <b>Aniversário na viagem: </b>
              {aniv ? `🎂 Faz aniversário em ${formatDate(aniv.data)}${aniv.idade != null ? ` (${aniv.idade} anos)` : ""}` : "Não faz aniversário durante esta viagem."}
            </div>
            {/* Aéreo próprio (0439): esconde os voos de grupo no portal do ExpedAmigo deste passageiro. */}
            <label className="flex cursor-pointer items-start gap-2 rounded-lg px-3 py-2.5 text-[12.5px]" style={{ background: "var(--card2)", border: "1px solid var(--line)" }}>
              <input type="checkbox" className="mt-0.5 h-4 w-4" checked={aereoProprio} disabled={somenteLeitura} onChange={(e) => setAereoProprio(e.target.checked)} />
              <span style={{ color: "var(--ink)" }}>
                <b>Compra o próprio aéreo</b> — comprou a passagem por conta própria (não com a agência).
                <span className="mt-0.5 block" style={{ color: "var(--ink2)" }}>Oculta os voos de grupo no portal do ExpedAmigo deste passageiro.</span>
              </span>
            </label>
            <Campo rotulo="Observações">
              <textarea className="rel-input" rows={3} value={f.observacoes} disabled={somenteLeitura} onChange={(e) => set("observacoes", e.target.value)} />
            </Campo>
            <Bloco titulo="Contato de emergência">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {txt("contato_emergencia_nome", "Nome")}
                {txt("contato_emergencia_fone", "Telefone", { mascara: mascaraTelefone })}
                {txt("contato_emergencia_vinculo", "Vínculo")}
              </div>
            </Bloco>
            <Bloco titulo="Endereço">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {txt("endereco_cep", "CEP")}
                <div className="col-span-2">{txt("endereco_rua", "Rua / Logradouro")}</div>
                {txt("endereco_numero", "Número")}
                {txt("endereco_complemento", "Complemento")}
                {txt("endereco_bairro", "Bairro")}
                <div className="col-span-2">{txt("endereco_cidade", "Cidade")}</div>
                {txt("endereco_estado", "Estado (UF)")}
              </div>
            </Bloco>

            <BlocoValoresPax exp={exp} paxId={pax.id} />

            <Bloco titulo="Documentos do passageiro">
              <PassaporteAnexo exp={exp} pax={pax} arquivos={dados.arquivos} onMudou={onMudou} />
              <div className="mt-3"><Drive expedicaoId={exp.id} passageiroId={pax.id} categorias={PASTAS_PAX} onMudou={onMudou} /></div>
            </Bloco>
            <Bloco titulo="Quarto e acompanhante">
              <QuartoAcompanhante pax={pax} quartos={dados.quartos} alocacoes={dados.alocacoes} todos={dados.pax} />
            </Bloco>
            <PerfilConexoes pax={pax} fotoUrl={pax.foto_arquivo_id ? dados.fotos[pax.foto_arquivo_id] : null} />
            <PasseiosEExtensoes exp={exp} pax={pax} onMudou={onMudou} />
            {/* 23/12: o Portal do Viajante é o acesso que funciona HOJE (o app de celular ainda não
                está no ar), e vem ANTES dele aqui. Estava atrás do `admin`, bem mais apertado que
                o servidor (api/_expAcesso.js: gerar link = admin OU exp_pode_decidir_inscricao) —
                então o Relacionamento, que é quem manda esses links, não via o bloco.
                `podeDecidirInscricao` é essa MESMA regra no contexto, e já inclui o Relacionamento
                mesmo em só-leitura. Reset de senha segue só pra admin (ele se esconde sozinho). */}
            {podeDecidirInscricao && <LiberarExpedAmigo pax={pax} onMudou={onMudou} />}
            {/* 0487: acesso ao app nasce na venda consolidada; aqui confere, copia o convite ou revoga (era da página completa). */}
            <AcessoAppDoPassageiro clienteId={pax.cliente_id} passageiroId={pax.id} nome={pax.nome_completo} somenteLeitura={somenteLeitura} />

            {!somenteLeitura && (
              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t" style={{ borderColor: "var(--line)" }}>
                <MudarExpedicao exp={exp} pax={pax} onMovido={onMovido} />
                {pax.status_reserva !== "Cancelado" && pax.status_reserva !== "Lead" && (
                  <Botao variante="perigo" onClick={() => setCancelando(true)}>Cancelar venda</Botao>
                )}
                <span className="inline-flex items-center gap-1 text-[12.5px]" style={{ color: "var(--err-ink)" }}>
                  <BotaoExcluir icone={false} rotulo="Remover desta expedição" titulo={`Remover "${pax.nome_completo}" desta expedição?`}
                    descricao="Remove o passageiro apenas desta expedição. A pessoa continua no sistema (na base global e em outras expedições, se houver) e os arquivos dela ficam guardados. Para apagá-la de vez, use Excluir da base."
                    onConfirmar={async () => {
                      const r = await removerPassageiro(pax.id);
                      avisar(r === "avulso" ? "Removido da expedição — a pessoa continua na base." : "Removido desta expedição.");
                      onMudou(); onFechar();
                    }} />
                </span>
                {/* Era do perfil do Clube de viajantes (PessoaGaveta). */}
                <span className="inline-flex items-center gap-1 text-[12.5px]" style={{ color: "var(--err-ink)" }}>
                  <BotaoExcluir icone={false} rotulo="Excluir da base" titulo={`Excluir "${pax.nome_completo}" da base?`} sucesso="Pessoa excluída da base"
                    descricao={nReservas > 1
                      ? `Esta pessoa está em ${nReservas} reservas. Excluir remove TODOS os registros dela do sistema, inclusive dessas expedições. Esta ação não pode ser desfeita.`
                      : "Remove a pessoa do sistema inteiro (desta expedição e da base). Esta ação não pode ser desfeita."}
                    onConfirmar={async () => { await excluirPessoa(pax.id); onMudou(); onFechar(); }} />
                </span>
              </div>
            )}
          </div>
        )}
        {aba === "prontidao" && (
          <div>
            <p className="text-[12px] mb-3" style={{ color: "var(--ink3)" }}>Clique numa exigência para editar ou anexar.</p>
            <ProntidaoConteudo exp={exp} pax={pax} resultado={resultado} requisitos={dados.requisitos.filter((r) => r.passageiro_id === pax.id)} arquivos={dados.arquivos} onMudou={onMudou} />
          </div>
        )}
        {aba === "saude" && (
          <div>
            <p className="text-[12px] mb-3" style={{ color: "var(--ink3)" }}>Questionário de saúde — compartilhado entre as expedições da pessoa. Salve no botão abaixo.</p>
            <SaudeCampos value={f.saude} onChange={(s) => setF((x) => ({ ...x, saude: s }))} expedicaoId={exp.id} passageiroId={pax.id} />
          </div>
        )}
        {aba === "expedicoes" && pessoa && (
          <div>
            <p className="text-[12px] mb-3" style={{ color: "var(--ink3)" }}>Todas as viagens desta pessoa. Clique pra abrir a reserva aqui mesmo.</p>
            <ListaExpedicoes pessoa={pessoa} abrirExp={abrirIda} />
          </div>
        )}
        {aba === "cliente" && (
          <BlocoFichaCliente passageiroIds={[pax.id]} passageiroAtual={pax.id} somenteLeitura={somenteLeitura} avisar={avisar} onMudou={onMudou}
            abrirIda={(i) => abrirIda(i.expedicao_id, i.id)} />
        )}
      </div>
    </Gaveta>
    <CancelarVendaModal aberto={cancelando} area="operacional" passageiros={[pax.id]}
      onFechar={() => { setCancelando(false); setF((x) => ({ ...x, status_reserva: inicial.status_reserva })); }}
      onFeito={(_r, msg) => { setCancelando(false); avisar(msg); onMudou(); onFechar(); }} />
    </>
  );
}
