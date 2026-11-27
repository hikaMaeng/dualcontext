// 고정 컬럼 형태 검사 SQL(기존 테이블 출처 목록 · 옛 테이블 조사원 관문 공용). $1 = 테이블 이름(null 이면 전부).
// 형태: public 스키마의 일반 · 분할 테이블, id · source_id · title(text|varchar) · body(text|varchar) · embedding vector(N>0), embedding_mrl 이 있으면 vector(M>0).
// 빌드 테이블(ds_u*_b*)은 뺀다. vector 차원이 정해지지 않은(atttypmod -1) 열은 형태가 아니다.
export const shapeSql = `
select c.relname as table,
       max(a.atttypmod) filter (where a.attname = 'embedding' and t.typname = 'vector') as dimensions,
       max(a.atttypmod) filter (where a.attname = 'embedding_mrl' and t.typname = 'vector') as mrl
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
  join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
  join pg_type t on t.oid = a.atttypid
 where c.relkind in ('r', 'p')
   and c.relname !~ '^ds_u[0-9]+_b[0-9]+$'
   and ($1::text is null or c.relname = $1)
 group by c.relname
having bool_or(a.attname = 'id')
   and bool_or(a.attname = 'source_id')
   and bool_or(a.attname = 'title' and t.typname in ('text', 'varchar'))
   and bool_or(a.attname = 'body' and t.typname in ('text', 'varchar'))
   and coalesce(max(a.atttypmod) filter (where a.attname = 'embedding' and t.typname = 'vector'), 0) > 0
   and (not bool_or(a.attname = 'embedding_mrl') or coalesce(max(a.atttypmod) filter (where a.attname = 'embedding_mrl' and t.typname = 'vector'), 0) > 0)
 order by c.relname`;
