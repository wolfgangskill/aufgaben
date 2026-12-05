-- ============================================================
-- Teil 10: Details an Aufgaben (mehrzeiliger Text, max. 5000 Zeichen)
-- Wird einmal im Supabase "SQL Editor" ausgeführt.
-- Die Suche findet auch Wörter aus den Details (search_all bekommt die Spalte in_details,
-- damit die App weiß, ob der Treffer aus den Details stammt).
-- ============================================================

alter table tasks add column details text check (details is null or length(details) <= 5000);

-- Suchspalte neu anlegen: Titel und Details zusammen (der alte Suchindex verschwindet mit der Spalte).
alter table tasks drop column search;
alter table tasks add column search tsvector
  generated always as (to_tsvector('german', title || ' ' || coalesce(details, ''))) stored;
create index tasks_search_idx on tasks using gin (search);

drop function if exists search_all(text);

create function search_all(q text)
returns table (
  kind text, id uuid, area_id uuid, head text, snippet text,
  status text, due_date date, priority smallint, updated_at timestamptz, stem_match boolean,
  tags text[], in_details boolean
)
language sql stable security invoker set search_path = public
as $$
  with qq as (
    select websearch_to_tsquery('german', q) as tsq,
           lower(btrim(q)) as needle,
           left(btrim(q), 1) = '#' as is_tag,
           lower(btrim(substr(btrim(q), 2))) as tagname,
           '%' || replace(replace(replace(btrim(q), '\', '\\'), '%', '\%'), '_', '\_') || '%' as pat
  ), hits as (
    select 'task'::text as kind, t.id, t.area_id, t.title as head,
           -- Auszug aus dem Titel, außer der Treffer steckt nur in den Details
           case when not (coalesce(to_tsvector('german', t.details) @@ qq.tsq, false) or coalesce(t.details ilike qq.pat, false))
                     or (to_tsvector('german', t.title) @@ qq.tsq) or t.title ilike qq.pat or qq.is_tag
                then t.title else t.details end as full_text,
           t.status, t.due_date, t.priority, t.updated_at,
           ((t.search @@ qq.tsq) and not qq.is_tag) as stem_match, ts_rank(t.search, qq.tsq) as rank,
           array(select g.name from task_tags x join tags g on g.id = x.tag_id
                 where x.task_id = t.id order by g.name) as tags,
           (not qq.is_tag
            and (coalesce(to_tsvector('german', t.details) @@ qq.tsq, false) or coalesce(t.details ilike qq.pat, false))
            and not ((to_tsvector('german', t.title) @@ qq.tsq) or t.title ilike qq.pat)) as in_details
    from tasks t, qq
    where length(btrim(q)) >= 2 and (
      case when qq.is_tag then
        exists (select 1 from task_tags x join tags g on g.id = x.tag_id
                where x.task_id = t.id and lower(g.name) = qq.tagname)
      else
        (t.search @@ qq.tsq) or t.title ilike qq.pat or t.details ilike qq.pat
        or exists (select 1 from task_tags x join tags g on g.id = x.tag_id
                   where x.task_id = t.id and g.name ilike qq.pat)
      end)
    union all
    select 'note', n.id, n.area_id, left(n.body, 300), n.body,
           null, null, null, n.updated_at,
           ((n.search @@ qq.tsq) and not qq.is_tag), ts_rank(n.search, qq.tsq),
           array(select g.name from note_tags x join tags g on g.id = x.tag_id
                 where x.note_id = n.id order by g.name),
           false
    from notes n, qq
    where length(btrim(q)) >= 2 and (
      case when qq.is_tag then
        exists (select 1 from note_tags x join tags g on g.id = x.tag_id
                where x.note_id = n.id and lower(g.name) = qq.tagname)
      else
        (n.search @@ qq.tsq) or n.body ilike qq.pat
        or exists (select 1 from note_tags x join tags g on g.id = x.tag_id
                   where x.note_id = n.id and g.name ilike qq.pat)
      end)
    order by stem_match desc, rank desc, updated_at desc
    limit 100
  )
  select h.kind, h.id, h.area_id, h.head,
         case
           when h.stem_match then ts_headline('german', h.full_text, (select tsq from qq),
                'StartSel=«, StopSel=», MaxWords=22, MinWords=8, ShortWord=2, MaxFragments=1')
           else substr(h.full_text,
                greatest(position((select needle from qq) in lower(h.full_text)) - 40, 1), 140)
         end as snippet,
         h.status, h.due_date, h.priority, h.updated_at, h.stem_match, h.tags, h.in_details
  from hits h
  order by h.stem_match desc, h.rank desc, h.updated_at desc;
$$;

revoke execute on function search_all(text) from public, anon;
grant execute on function search_all(text) to authenticated;
