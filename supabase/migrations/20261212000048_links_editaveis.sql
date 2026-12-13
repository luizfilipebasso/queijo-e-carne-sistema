-- Links importantes pela tela (dono, 12/12/2026): dono, gerente e assistente administrativo da unidade
-- (private.eh_equipe) incluem links novos, alteram o nome e o endereço e apagam os links que não são PDF.
-- O PDF guardado (coluna arquivo) continua sendo trocado só pelo "Enviar PDF" (public.marcar_arquivo_enviado):
-- pela tela não dá para criar, mudar nem apagar link de PDF.
create policy "equipe da unidade inclui" on public.links_importantes for insert to authenticated
with check (private.eh_equipe(unidade) and arquivo is null and url is not null);
create policy "equipe da unidade altera" on public.links_importantes for update to authenticated
using (private.eh_equipe(unidade)) with check (private.eh_equipe(unidade));
create policy "equipe da unidade apaga" on public.links_importantes for delete to authenticated
using (private.eh_equipe(unidade) and arquivo is null);

-- Só estas colunas podem ser escritas pelo site (o arquivo do PDF e a unidade não mudam por aqui).
revoke insert, update on public.links_importantes from authenticated;
grant insert (unidade, titulo, url, icone, ordem) on public.links_importantes to authenticated;
grant update (titulo, url) on public.links_importantes to authenticated;

alter table public.links_importantes add constraint links_importantes_titulo_tamanho check (length(titulo) <= 60);
alter table public.links_importantes add constraint links_importantes_url_tamanho check (url is null or length(url) <= 2000);
