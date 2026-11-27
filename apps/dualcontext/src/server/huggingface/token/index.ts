import type pg from "pg";
import type { HfSettingsInput, HfSettingsView } from "dualcontext_domain/common";

/** 토큰 값(서버 안에서만 쓴다. 응답 · 로그에 넣지 않는다). 없으면 빈 문자열. */
export async function readHfToken(pool: pg.Pool): Promise<string> {
  throw new Error("not implemented: huggingface/token");
}

/** 저장 여부만 담은 보기. */
export async function readHfSettings(pool: pg.Pool): Promise<HfSettingsView> {
  throw new Error("not implemented: huggingface/token");
}

/** token 이 비면 유지, clear 면 지운다. 저장 뒤의 보기를 돌려준다. */
export async function writeHfSettings(pool: pg.Pool, input: HfSettingsInput): Promise<HfSettingsView> {
  throw new Error("not implemented: huggingface/token");
}
