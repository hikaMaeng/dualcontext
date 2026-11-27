// 허깅페이스 토큰 저장(hf_settings 단일 행, docker/initdb/012_user_datasets.sql).
// 상태: 키 id=1, 범위 서버 전체, 수명 관리자가 지울 때까지, 상한 1행, 비우는 주체 관리자(PUT clear). 토큰 값은 이 파일과 http 계층 밖으로 나가지 않는다.
import type pg from "pg";
import type { HfSettingsInput, HfSettingsView } from "dualcontext_domain/common";

/** 토큰 값(서버 안에서만 쓴다. 응답 · 로그에 넣지 않는다). 없으면 빈 문자열. */
export async function readHfToken(pool: pg.Pool): Promise<string> {
  const { rows } = await pool.query<{ token: string }>("select token from hf_settings where id = 1");
  return rows[0]?.token ?? "";
}

/** 저장 여부만 담은 보기. */
export async function readHfSettings(pool: pg.Pool): Promise<HfSettingsView> {
  const { rows } = await pool.query<{ has_token: boolean; updated_at: Date | string | null }>("select token <> '' as has_token, updated_at from hf_settings where id = 1");
  const row = rows[0];
  if (!row) return { hasToken: false, updatedAt: null };
  return { hasToken: row.has_token, updatedAt: row.updated_at === null ? null : new Date(row.updated_at).toISOString() };
}

/** token 이 비면 유지, clear 면 지운다. 저장 뒤의 보기를 돌려준다. 값의 형식 검사는 라우터(zod)가 한다. */
export async function writeHfSettings(pool: pg.Pool, input: HfSettingsInput): Promise<HfSettingsView> {
  const token = input.clear ? "" : (input.token ?? "").trim();
  if (input.clear || token !== "") {
    await pool.query(
      "insert into hf_settings (id, token, updated_at) values (1, $1, now()) on conflict (id) do update set token = excluded.token, updated_at = excluded.updated_at",
      [token]
    );
  }
  return readHfSettings(pool);
}
