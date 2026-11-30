// src/fin/cartoes/useCadastros.ts — cartões, centros, categorias e pessoas (as listas que toda tela de cartões usa).
import { useCallback, useEffect, useState } from "react";
import { listarCartoes, listarCategorias, listarCentros, listarPessoas, type Cadastro, type Cartao, type Pessoa } from "./api";

export interface Cadastros { cartoes: Cartao[]; centros: Cadastro[]; categorias: Cadastro[]; pessoas: Pessoa[] }

export function useCadastros() {
  const [c, setC] = useState<Cadastros>({ cartoes: [], centros: [], categorias: [], pessoas: [] });
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const recarregar = useCallback(async () => {
    try {
      const [cartoes, centros, categorias, pessoas] = await Promise.all([listarCartoes(), listarCentros(), listarCategorias(), listarPessoas().catch(() => [] as Pessoa[])]);
      setC({ cartoes, centros, categorias, pessoas }); setErro(null);
    } catch (e) { setErro(e instanceof Error ? e.message : "Não carregou."); } finally { setCarregando(false); }
  }, []);
  useEffect(() => { void recarregar(); }, [recarregar]);
  return { ...c, carregando, erro, recarregar };
}
