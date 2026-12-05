-- ============================================================
-- Teil 11: Jede Aufgabe und jede Notiz gehört zu genau einer Area ODER genau einer Ressource
-- Wird einmal im Supabase "SQL Editor" ausgeführt (nach 01 bis 10).
--   - tasks bekommt resource_id (notes hat sie schon aus Teil 9)
--   - area_id darf leer sein, aber genau eines von area_id / resource_id muss gesetzt sein
--   - eine Ressource lässt sich nur löschen, wenn nichts mehr darin liegt (wie bei Areas)
--   - search_all liefert zusätzlich resource_id
-- Voraussetzung: keine Notiz hat bisher Area UND Ressource (vorher geprüft: es gibt keine Ressourcen).
-- ============================================================

alter table tasks add column resource_id uuid references resources(id) on delete restrict;
create index tasks_resource_idx on tasks (resource_id) where resource_id is not null;

-- Notizen: früher "bei Löschen der Ressource Zuordnung entfernen", jetzt "Löschen verbieten, solange etwas darin liegt"
alter table notes drop constraint notes_resource_id_fkey;
alter table notes add constraint notes_resource_id_fkey
  foreign key (resource_id) references resources(id) on delete restrict;

alter table tasks alter column area_id drop not null;
alter table notes alter column area_id drop not null;

alter table tasks add constraint tasks_place_check check (num_nonnulls(area_id, resource_id) = 1);
alter table notes add constraint notes_place_check check (num_nonnulls(area_id, resource_id) = 1);

-- Suche: Ergebnis bekommt resource_id
drop function if exists search_all(text);

create function search_all(q text)
returns table (
  kind text, id uuid, area_id uuid, resource_id uuid, head text, snippet text,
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
    select 'task'::text as kind, t.id, t.area_id, t.resource_id, t.title as head,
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
    select 'note', n.id, n.area_id, n.resource_id, left(n.body, 300), n.body,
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
  select h.kind, h.id, h.area_id, h.resource_id, h.head,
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
