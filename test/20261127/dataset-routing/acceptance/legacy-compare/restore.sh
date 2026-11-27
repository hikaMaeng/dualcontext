#!/usr/bin/env bash
# 임시 볼륨에 옛 운영 덤프를 복원한다(새 initdb 는 돌리지 않는다: 096f753 상태 그대로).
set -euo pipefail
P=/var/lib/postgresql/data/pgdata
S=/var/run/postgresql
mkdir -p "$P"
initdb -D "$P" -U postgres --auth=trust --encoding=UTF8 --locale=C.UTF-8 >/dev/null
pg_ctl -D "$P" -o "-c listen_addresses= -c unix_socket_directories=$S" -w start >/dev/null
createdb -h $S -U postgres dualcontext
pg_restore -h $S -U postgres -d dualcontext --no-owner /dump/predeploy.dump 2>&1 | tail -5 || true
q() { psql -h $S -U postgres -d dualcontext -tAc "$1"; }
echo "researchers=$(q 'select count(*) from researchers')"
echo "table_researchers=$(q "select count(*) from researchers where config ? 'table'")"
echo "ds_tables=$(q "select string_agg(relname, ',' order by relname) from pg_class where relkind='r' and relname like 'ds\_%'")"
echo "datasets_table=$(q "select to_regclass('datasets')")"
# 이전 전 기준선: 옛 조사원 설정과 ds_* 테이블 내용 해시
q "select id, name, config::text from researchers where config ? 'table' order by id" > /out/before-researchers.tsv
for t in $(q "select relname from pg_class where relkind='r' and relname like 'ds\_%' order by relname"); do
  echo "$t $(q "select count(*) || ' ' || md5(coalesce(string_agg(id::text || coalesce(source_id,'') || title || body || coalesce(embedding::text,''), '|' order by id), '')) from \"$t\"")"
done > /out/before-tables.txt
pg_ctl -D "$P" -m fast stop >/dev/null
echo done
