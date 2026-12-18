// src/rel/clientes/JuntarDupla.tsx
// -----------------------------------------------------------------------------
// Juntar duas fichas PARECIDAS (telefone, e-mail ou nome iguais): é só suspeita,
// então pede o CPF (ou o passaporte) da pessoa. Sem documento, só com a
// confirmação extra — e o banco confere a permissão (0538, 17/12/2026).
// -----------------------------------------------------------------------------
import { useState } from "react";
import { cpfValido, juntarPeloDocumento, mascaraCpf, soDigitos } from "@/clientes/cadastro/api";
import { Aviso, Botao, Campo, Entrada, Modal } from "../ui";

export interface LadoDaDupla { id: string; nome: string; detalhe?: string }

export default function JuntarDupla({ a, b, onFechar, onJuntou }: { a: LadoDaDupla; b: LadoDaDupla; onFechar: () => void; onJuntou: () => void }) {
  const [manter, setManter] = useState(a.id);
  const [tipo, setTipo] = useState<"cpf" | "passaporte" | "nenhum">("cpf");
  const [numero, setNumero] = useState("");
  const [conferi, setConferi] = useState(false);
  const [pedirConferir, setPedirConferir] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const temNumero = tipo === "cpf" ? cpfValido(numero) : tipo === "passaporte" ? numero.length >= 5 : true;
  const mostraConferir = tipo === "nenhum" || pedirConferir;

  async function juntar() {
    setOcupado(true); setErro(null);
    try {
      await juntarPeloDocumento(manter, manter === a.id ? b.id : a.id,
        tipo === "cpf" ? { cpf: soDigitos(numero) } : tipo === "passaporte" ? { passaporte: numero } : { semDocumento: true }, conferi);
      onJuntou();
    } catch (e) {
      const t = (e as Error).message;
      if (/confirme que é a mesma pessoa/i.test(t)) setPedirConferir(true);
      setErro(t); setOcupado(false);
    }
  }

  return (
    <Modal aberto titulo="Juntar fichas" onFechar={onFechar} rodape={<>
      <Botao variante="fantasma" onClick={onFechar} disabled={ocupado}>Cancelar</Botao>
      <Botao variante="primario" disabled={ocupado || !temNumero || (mostraConferir && !conferi)} onClick={() => void juntar()}>{ocupado ? "Juntando…" : "É a mesma pessoa, juntar"}</Botao>
    </>}>
      <div className="space-y-3 text-[13.5px]" style={{ color: "var(--ink2)" }}>
        <p>Qual ficha <b>fica</b>? A outra completa o que faltar, e as viagens, vendas e conversas passam junto.</p>
        {[a, b].map((x) => (
          <label key={x.id} className="flex items-center gap-3 p-3 rounded-xl cursor-pointer" style={{ border: `2px solid ${manter === x.id ? "var(--rel)" : "var(--line)"}`, background: manter === x.id ? "var(--rel-soft)" : "transparent" }}>
            <input type="radio" name="manter" checked={manter === x.id} onChange={() => setManter(x.id)} />
            <span className="text-sm font-semibold" style={{ color: "var(--ink)" }}>{x.nome}</span>
            {x.detalhe && <span className="text-[12px]" style={{ color: "var(--ink3)" }}>{x.detalhe}</span>}
          </label>
        ))}
        {tipo !== "nenhum" && (
          <Campo rotulo={tipo === "cpf" ? "CPF da pessoa" : "Passaporte da pessoa"} dica="Telefone, e-mail e nome podem ser de outra pessoa da família. O documento confirma quem é.">
            <Entrada autoFocus value={numero} inputMode={tipo === "cpf" ? "numeric" : "text"} placeholder={tipo === "cpf" ? "000.000.000-00" : "AB123456"}
              onChange={(e) => { setErro(null); setNumero(tipo === "cpf" ? mascaraCpf(e.target.value) : e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "")); }} />
          </Campo>
        )}
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {([["cpf", "Usar o CPF"], ["passaporte", "Usar o passaporte"], ["nenhum", "Não tenho o documento"]] as const).filter(([k]) => k !== tipo).map(([k, r]) => (
            <button key={k} type="button" className="underline text-[12.5px]" style={{ color: "var(--ink3)" }}
              onClick={() => { setTipo(k); setNumero(""); setErro(null); setConferi(false); setPedirConferir(false); }}>{r}</button>
          ))}
        </div>
        {mostraConferir && (
          <label className="flex items-start gap-2 rounded-xl p-3" style={{ background: "var(--warn-bg)", color: "var(--warn-ink)" }}>
            <input type="checkbox" className="mt-0.5" checked={conferi} onChange={(e) => setConferi(e.target.checked)} />
            <span>{tipo === "nenhum" ? "Vou juntar sem documento. Conferi com o cliente e é a mesma pessoa." : "Conferi com o cliente e é a mesma pessoa."}</span>
          </label>
        )}
        {erro && <Aviso tom="erro">{erro}</Aviso>}
      </div>
    </Modal>
  );
}
