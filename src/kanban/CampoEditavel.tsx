// src/kanban/CampoEditavel.tsx
// -----------------------------------------------------------------------------
// Um campo da ficha, como no Bitrix: mostra o valor e, se pode editar, vira
// caixa ao clicar. Enter (ou "Salvar") grava pela API; Esc desiste.
// O tipo do campo (kb_campos.tipo) decide a caixa: texto, número, data, lista…
// -----------------------------------------------------------------------------
import { useState, type KeyboardEvent, type MouseEvent } from "react";
import { Btn } from "@/components/ui";
import { formatarCampo, simNao, valorParaEnviar, valorParaInput } from "./logica";
import type { KbCampo, UsuarioQs } from "./tipos";

export default function CampoEditavel({ campo, valor, usuarios, nomes, moeda, onSalvar }: {
  campo: KbCampo;
  valor: unknown;
  usuarios: UsuarioQs[];
  /** id → nome (pra mostrar campo de pessoa). */
  nomes: Map<string, string>;
  moeda: string;
  /** Grava o valor (já convertido). Lança erro se a API recusar. */
  onSalvar: (valor: unknown) => Promise<void>;
}) {
  const [editando, setEditando] = useState(false);
  const [texto, setTexto] = useState("");
  const [lista, setLista] = useState<string[]>([]);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const mostrado = formatarCampo(campo, valor, { usuarios: nomes, moeda });
  // Campo de pessoa vindo do Bitrix guarda o ID do Bitrix, não o do QS: não dá pra editar por aqui.
  const podeEditar = campo.editavel && !(campo.tipo === "usuario" && campo.origem === "bitrix");

  function abrir() {
    if (!podeEditar || salvando) return;
    setErro(null);
    setTexto(valorParaInput(campo.tipo, valor, undefined, campo.origem));
    setLista(Array.isArray(valor) ? valor.map(String) : valor == null || valor === "" ? [] : String(valor).split(",").map((s) => s.trim()));
    setEditando(true);
  }

  async function salvar() {
    const bruto = campo.tipo === "multipla" ? lista
      // data e hora: o <input> dá hora local de Brasília; vai com o fuso pro servidor não errar 3h
      : campo.tipo === "data_hora" && texto ? `${texto}:00-03:00`
      : texto;
    const v = valorParaEnviar(campo.tipo, bruto);
    if (campo.obrigatorio && (v == null || (Array.isArray(v) && !v.length))) { setErro("Este campo é obrigatório."); return; }
    setSalvando(true);
    setErro(null);
    try {
      await onSalvar(v);
      setEditando(false);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não deu pra salvar.");
    } finally {
      setSalvando(false);
    }
  }

  const teclas = (e: KeyboardEvent) => {
    if (e.key === "Escape") { e.stopPropagation(); setEditando(false); }
    if (e.key === "Enter" && campo.tipo !== "texto_longo" && !e.shiftKey) { e.preventDefault(); void salvar(); }
  };

  return (
    <div className="kb-campo">
      <span className="kb-campo__r">{campo.rotulo}{campo.obrigatorio && <b title="Obrigatório"> *</b>}</span>
      {editando ? (
        <div className="kb-campo__ed" onKeyDown={teclas}>
          {caixa()}
          {erro && <span className="kb-erro-txt">{erro}</span>}
          <div className="kb-campo__ed-acoes">
            <Btn size="sm" variant="primary" onClick={() => void salvar()} disabled={salvando}>{salvando ? "Salvando…" : "Salvar"}</Btn>
            <Btn size="sm" variant="ghost" onClick={() => setEditando(false)} disabled={salvando}>Cancelar</Btn>
          </div>
        </div>
      ) : (
        <div className={`kb-campo__v${podeEditar ? " kb-campo__v--edit" : ""}`} onClick={abrir}
          role={podeEditar ? "button" : undefined} tabIndex={podeEditar ? 0 : undefined}
          title={podeEditar ? "Clique para editar" : undefined}
          onKeyDown={(e) => { if (podeEditar && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); abrir(); } }}>
          {mostrado ? link(mostrado) : <span className="kb-campo__vazio">{podeEditar ? "Preencher" : "—"}</span>}
        </div>
      )}
    </div>
  );

  /** Telefone, e-mail e link viram clicáveis (sem abrir a edição). */
  function link(t: string) {
    const parar = (e: MouseEvent) => e.stopPropagation();
    if (campo.tipo === "telefone") return <a href={`tel:${t.replace(/[^\d+]/g, "")}`} onClick={parar}>{t}</a>;
    if (campo.tipo === "email") return <a href={`mailto:${t}`} onClick={parar}>{t}</a>;
    if (campo.tipo === "link") {
      const url = /^https?:\/\//i.test(t) ? t : `https://${t}`;
      return <a href={url} target="_blank" rel="noopener noreferrer" onClick={parar}>{t}</a>;
    }
    return t;
  }

  function caixa() {
    switch (campo.tipo) {
      case "texto_longo":
        return <textarea className="kb-ta" autoFocus value={texto} onChange={(e) => setTexto(e.target.value)} />;
      case "numero":
      case "dinheiro":
        return <input className="kb-in" type="number" step={campo.tipo === "dinheiro" ? "0.01" : "any"} autoFocus value={texto} onChange={(e) => setTexto(e.target.value)} />;
      case "data":
        return <input className="kb-in" type="date" autoFocus value={texto} onChange={(e) => setTexto(e.target.value)} />;
      case "data_hora":
        return <input className="kb-in" type="datetime-local" autoFocus value={texto} onChange={(e) => setTexto(e.target.value)} />;
      case "lista":
        return (
          <select className="kb-sel" autoFocus value={texto} onChange={(e) => setTexto(e.target.value)}>
            <option value="">— vazio —</option>
            {campo.opcoes.map((o) => <option key={o.id} value={o.id}>{o.rotulo}</option>)}
          </select>
        );
      case "multipla":
        return (
          <div className="kb-checks">
            {campo.opcoes.map((o) => (
              <label key={o.id}>
                <input type="checkbox" checked={lista.includes(String(o.id))}
                  onChange={(e) => setLista((l) => (e.target.checked ? [...l, String(o.id)] : l.filter((x) => x !== String(o.id))))} />
                {o.rotulo}
              </label>
            ))}
            {!campo.opcoes.length && <span className="kb-campo__vazio">Sem opções configuradas.</span>}
          </div>
        );
      case "sim_nao":
        return (
          <select className="kb-sel" autoFocus value={texto === "" ? "" : simNao(texto) ? "sim" : "nao"} onChange={(e) => setTexto(e.target.value)}>
            <option value="">— vazio —</option>
            <option value="sim">Sim</option>
            <option value="nao">Não</option>
          </select>
        );
      case "usuario":
        return (
          <select className="kb-sel" autoFocus value={texto} onChange={(e) => setTexto(e.target.value)}>
            <option value="">— ninguém —</option>
            {usuarios.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        );
      default:
        return <input className="kb-in" type={campo.tipo === "email" ? "email" : campo.tipo === "telefone" ? "tel" : campo.tipo === "link" ? "url" : "text"}
          autoFocus value={texto} onChange={(e) => setTexto(e.target.value)} />;
    }
  }
}
