-- Reserva atómica de un mensaje automático de ML antes de mandarlo.
-- La tarea corre desde dos lados (reloj cada 10 min y cada mail de ML): sin esto, dos vueltas
-- simultáneas podían mandar el mismo mensaje. Sólo una gana la reserva; la otra no manda.
--   p_data: { row: {...registro de ml_msg_log...}, expect_sent: int|null, expect_state: text|null }
--   expect_sent null  -> sólo si todavía no existe el registro
--   expect_sent n     -> sólo si el registro sigue con ese "sent" y ese estado (nadie lo tocó)
do $mig$
declare d text;
begin
  select pg_get_functiondef(p.oid) into d from pg_proc p where p.proname = 'ml_pro' and p.pronamespace = 'public'::regnamespace;
  if position('msg_claim' in d) > 0 then return; end if;
  d := replace(d, $x$  elsif p_action = 'trim_purchases' then$x$, $x$  elsif p_action = 'msg_claim' then
    declare r jsonb := p_data->'row'; v_n int := 0; v_set text;
    begin
      if r is null or r->>'kind' is null or r->>'ref' is null then raise exception 'Falta el registro'; end if;
      if p_data->'expect_sent' is null or jsonb_typeof(p_data->'expect_sent') = 'null' then
        select string_agg(quote_ident(c.column_name), ', ') into v_cols
          from information_schema.columns c where c.table_schema = 'public' and c.table_name = 'ml_msg_log' and (c.column_name = 'org_id' or r ? c.column_name);
        execute format('insert into public.ml_msg_log (%s) select %s from jsonb_populate_record(null::public.ml_msg_log, $2 || jsonb_build_object(''org_id'', $1)) on conflict do nothing', v_cols, v_cols)
          using v_org, r;
        get diagnostics v_n = row_count;
      else
        select string_agg(format('%1$I = (jsonb_populate_record(null::public.ml_msg_log, $2)).%1$I', c.column_name), ', ') into v_set
          from information_schema.columns c where c.table_schema = 'public' and c.table_name = 'ml_msg_log' and r ? c.column_name and c.column_name not in ('org_id', 'kind', 'ref');
        execute format('update public.ml_msg_log set %s where org_id = $1 and kind = $2->>''kind'' and ref = $2->>''ref'' and sent = $3 and coalesce(state, '''') = coalesce($4, coalesce(state, ''''))', v_set)
          using v_org, r, (p_data->>'expect_sent')::int, p_data->>'expect_state';
        get diagnostics v_n = row_count;
      end if;
      return jsonb_build_object('ok', v_n = 1);
    end;
  elsif p_action = 'trim_purchases' then$x$);
  execute d;
end $mig$;
