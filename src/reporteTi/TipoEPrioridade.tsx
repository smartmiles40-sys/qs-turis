// src/reporteTi/TipoEPrioridade.tsx — "O que é" + prioridade, usados no botão direito e na Nova solicitação.
import { PRIORIDADE, TIPO, type Prioridade, type TipoReporte } from "./api";

export function TipoEPrioridade({ tipo, setTipo, prioridade, setPrioridade }: {
  tipo: TipoReporte; setTipo: (t: TipoReporte) => void; prioridade: Prioridade; setPrioridade: (p: Prioridade) => void;
}) {
  return (
    <div className="rti-tp">
      <div className="rti-campo">
        <span>O que é</span>
        <div className="rti-seg" role="radiogroup" aria-label="O que é">
          {(Object.keys(TIPO) as TipoReporte[]).map((t) => (
            <button key={t} type="button" role="radio" aria-checked={tipo === t} className={tipo === t ? "rti-seg-on" : ""} onClick={() => setTipo(t)}>
              <span aria-hidden>{TIPO[t].ico}</span> {TIPO[t].rotulo}
            </button>
          ))}
        </div>
      </div>
      <label className="rti-campo">
        <span>Prioridade</span>
        <select value={prioridade} onChange={(e) => setPrioridade(e.target.value as Prioridade)}>
          {(Object.keys(PRIORIDADE) as Prioridade[]).map((p) => <option key={p} value={p}>{PRIORIDADE[p].rotulo}</option>)}
        </select>
      </label>
    </div>
  );
}
