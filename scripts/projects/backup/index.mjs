import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import path from "node:path";
import { checkOwnership, dataDir, inspect, maintenanceService, volumeName, withCompose } from "../docker/index.mjs";
import { paths, privateDirectory, writeJson } from "../state/index.mjs";

const postgresOnly = String.raw`export LC_ALL=C
export PGHOST=/var/run/postgresql
export PGDATA=/var/lib/postgresql/data/pgdata
trap 'pg_ctl -s -w stop -m fast >/dev/null 2>&1 || true' EXIT
start_pg() {
  pg_ctl -s -w start -o "-c listen_addresses= -c unix_socket_directories=$PGHOST" >/dev/null
}
table_counts() {
  psql -X -U postgres -d dualcontext -v ON_ERROR_STOP=1 -Atq <<'SQL'
select format('select %L || chr(9) || count(*) from %I.%I;', schemaname || '.' || tablename, schemaname, tablename)
from pg_tables where schemaname = 'public' order by tablename;
\gexec
SQL
}
`;

function helper(script) {
  return ["run", "--rm", "--no-deps", "-T", "--pull", "never", "--entrypoint", "/bin/bash",
    maintenanceService, "-euc", script];
}

async function exportFile(compose, script, file) {
  const descriptor = fs.openSync(file, "wx", 0o600);
  try {
    await compose.stream(helper(script), ["ignore", descriptor, "pipe"]);
  } finally {
    fs.closeSync(descriptor);
  }
  if (fs.statSync(file).size === 0) throw new Error(`Maintenance produced an empty ${path.basename(file)}.`);
}

const schemaFacts = String.raw`cd /opt/dualcontext/initdb
sha256sum *.sql
table_counts
`;

export async function backupAndVerify(docker, project, release) {
  const original = checkOwnership(docker, project, { mustExist: true, legacy: release.legacy });
  if (original.State.Running || original.State.ExitCode !== 0) throw new Error("The database did not shut down cleanly.");
  const nonce = randomUUID().replaceAll("-", "").slice(0, 16);
  const directory = path.join(paths.backups, `p-${project.id}`, `${new Date().toISOString().replaceAll(/[:.]/g, "-")}-${nonce}`);
  privateDirectory(directory);
  const archive = path.join(directory, "volume.tar.gz");
  const dump = path.join(directory, "database.dump");
  const originalFacts = path.join(directory, "original.tsv");
  const restoredFacts = path.join(directory, "restored.tsv");
  await withCompose(docker, project, release, async (compose) => {
    await exportFile(compose, `${postgresOnly}
test "$(pg_controldata "$PGDATA" | awk -F': *' '/^Database cluster state:/ {print $2}')" = "shut down"
tar --exclude=./workspace -C ${dataDir} -czf - .
`, archive);
    await exportFile(compose, `${postgresOnly}
start_pg
pg_dump -U postgres -d dualcontext --format=custom
`, dump);
    await exportFile(compose, `${postgresOnly}\nstart_pg\n${schemaFacts}`, originalFacts);
  });

  const restore = { ...project, stack: `dualcontext-restore-${nonce}` };
  const restoreVolume = volumeName(restore);
  if (inspect(docker, "volume", restoreVolume)) throw new Error("The restore volume already exists.");
  try {
    await withCompose(docker, restore, release, async (compose) => {
      const input = fs.openSync(dump, "r");
      const output = fs.openSync(restoredFacts, "wx", 0o600);
      try {
        await compose.stream(helper(`${postgresOnly}
test ! -e "$PGDATA/PG_VERSION"
initdb -D "$PGDATA" -U postgres --auth=trust --encoding=UTF8 --locale=C.UTF-8 >/dev/null
start_pg
createdb -U postgres dualcontext
pg_restore --exit-on-error -U postgres -d dualcontext
for sql in /opt/dualcontext/initdb/*.sql; do
  psql -X -U postgres -d dualcontext -v ON_ERROR_STOP=1 -q -f "$sql" >/dev/null
done
${schemaFacts}
`), [input, output, "pipe"]);
      } finally {
        fs.closeSync(output);
        fs.closeSync(input);
      }
    });
    if (!fs.readFileSync(originalFacts).equals(fs.readFileSync(restoredFacts))) {
      throw new Error("Restored table counts or SQL files differ from the source.");
    }
  } finally {
    const volume = inspect(docker, "volume", restoreVolume);
    if (volume?.Labels?.["com.docker.compose.project"] === restore.stack
      && volume.Labels["com.docker.compose.volume"] === "dualcontext_data") {
      docker.run(["volume", "rm", restoreVolume]);
    }
  }
  writeJson(path.join(directory, "verified.json"), {
    project: project.id, volume: volumeName(project), image: release.image, sql: release.sql,
    archiveBytes: fs.statSync(archive).size, dumpBytes: fs.statSync(dump).size,
    verifiedAt: new Date().toISOString(), restore: "empty-cluster, initdb reapplied, table counts match"
  });
  return directory;
}
