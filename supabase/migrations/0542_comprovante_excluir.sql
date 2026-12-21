-- 0542: VENDEDOR PODE EXCLUIR O COMPROVANTE ENQUANTO SOBE A VENDA (21/12/2026).
-- Antes, depois de anexar, o comprovante ficava preso na linha até o Financeiro
-- conferir. Se o vendedor anexou o arquivo errado, ou o pagamento foi em 2 Pix e
-- ele precisava dividir em 2 linhas, não tinha como tirar.
--
-- Agora: enquanto está "a conferir" (ou foi recusado), quem anexou, a gestão ou o
-- Financeiro podem excluir e anexar de novo. Depois que o Financeiro CONFERIU,
-- não sai mais por aqui: aí é pedido ao Financeiro.
-- O arquivo continua guardado na pasta (só a linha sai da fila).
-- Pode rodar mais de uma vez.

create or replace function public.venda_comprovante_excluir(p_id uuid)
returns boolean
language plpgsql security definer set search_path to 'public' as $$
declare r qs_venda_comprovantes;
begin
  if auth.uid() is null or app_eh_cliente() then raise exception 'sem-permissao'; end if;
  select * into r from qs_venda_comprovantes where id = p_id for update;
  if not found then raise exception 'comprovante-nao-encontrado'; end if;
  if r.status = 'conferido' then raise exception 'ja-conferido-peca-ao-financeiro'; end if;
  if not (r.criado_por = auth.uid() or qs_is_manager() or fin_tem_acesso()) then
    raise exception 'so-quem-anexou-pode-excluir';
  end if;
  delete from qs_venda_comprovantes where id = p_id;
  return true;
end $$;
revoke all on function public.venda_comprovante_excluir(uuid) from public, anon;
grant execute on function public.venda_comprovante_excluir(uuid) to authenticated;

select to_regprocedure('public.venda_comprovante_excluir(uuid)') is not null as comprovante_excluir_ok;
