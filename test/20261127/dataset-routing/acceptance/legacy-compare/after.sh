#!/usr/bin/env bash
# 새 이미지 기동 뒤(이전 후) 상태를 이전 전과 같은 질의로 기록한다.
set -euo pipefail
S=/var/run/postgresql
q() { psql -h $S -U postgres -d dualcontext -tAc "$1"; }
tag=${1:-after}
q "select id, name, config::text from researchers where config ? 'table' order by id" > /out/$tag-researchers.tsv
for t in $(q "select relname from pg_class where relkind='r' and relname like 'ds\_%' and relname !~ '^ds_u[0-9]+_b[0-9]+$' order by relname"); do
  echo "$t $(q "select count(*) || ' ' || md5(coalesce(string_agg(id::text || coalesce(source_id,'') || title || body || coalesce(embedding::text,''), '|' order by id), '')) from \"$t\"")"
done > /out/$tag-tables.txt
q "select d.id, d.name, d.source->>'table', b.status, b.documents_read, b.vectors_stored, d.created_at from datasets d left join dataset_builds b on b.id = d.active_build_id order by d.id" > /out/$tag-datasets.tsv
echo "datasets=$(q 'select count(*) from datasets') distinct_tables=$(q "select count(distinct source->>'table') from datasets where source->>'kind'='table'") builds=$(q 'select count(*) from dataset_builds')"
echo "researchers=$(q 'select count(*) from researchers') table_researchers=$(q "select count(*) from researchers where config ? 'table'") dataset_researchers=$(q "select count(*) from researchers where config ? 'datasetId'")"
