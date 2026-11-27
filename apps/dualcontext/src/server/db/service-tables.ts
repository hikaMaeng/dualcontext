// 서비스 자체 테이블(docker/initdb/*.sql 이 만드는 것 중 자료 테이블 ds_* 를 뺀 전부). 설정 · 비밀(hf_settings.token,
// ai_server 의 API 키)과 실행 기록이 들어 있어 어떤 조사원 · 데이터셋 설정으로도 읽히면 안 된다.
// 새 테이블을 initdb 에 더하면 여기에도 더한다: service-tables.test.ts 가 initdb 의 CREATE TABLE 과 이 목록을 대조해 빠지면 실패한다.
export const serviceTables: ReadonlySet<string> = new Set([
  // 002_schema.sql
  "researchers",
  "procedures",
  "seed_state",
  "researcher_procedures",
  "router_config",
  "routers",
  "researcher_groups",
  "writers",
  "augment_runs",
  "ai_server",
  // 004_crawler.sql
  "crawl_state",
  "crawl_pages",
  "crawl_chunks",
  // 007_plan.sql · 008_run_nodes.sql
  "plan_config",
  "augment_run_nodes",
  // 012_user_datasets.sql
  "datasets",
  "dataset_builds",
  "hf_settings",
  // 013_routing_authoring.sql
  "routing_queries",
  "routing_checks",
  "routing_findings"
]);

/** 서비스 자체 테이블인가(대소문자 무시: 따옴표 없는 식별자는 PostgreSQL 이 소문자로 접는다). */
export const isServiceTable = (name: string): boolean => serviceTables.has(name.toLowerCase());
