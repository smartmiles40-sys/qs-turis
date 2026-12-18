// api/_fichaPorCpf.js
// CPF é a chave da pessoa, passaporte é a segunda (0538, 17/12/2026). A mesma regra
// do banco (_cad_pode_ser): com CPF em mãos, ficha achada por telefone só serve se
// for do mesmo CPF, ou se não tiver CPF e o primeiro nome bater.
const SEM_NOME = /^cliente( \d+| do bitrix)$/i;
export const primeiroNome = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[^a-zA-Z ]/g, ' ').trim().toLowerCase().split(/\s+/)[0] || '';

export function podeSerAPessoa(ficha, p) {
  if (!ficha) return false;
  if (!p?.cpf) return true;
  if (ficha.cpf) return ficha.cpf === p.cpf;
  return !p.nome || SEM_NOME.test(String(ficha.nome || '').trim()) || primeiroNome(ficha.nome) === primeiroNome(p.nome);
}
/** CPF diferente nas duas pontas = outra pessoa, sempre. */
export const cpfBate = (ficha, p) => !!ficha && !(ficha.cpf && p?.cpf && ficha.cpf !== p.cpf);
