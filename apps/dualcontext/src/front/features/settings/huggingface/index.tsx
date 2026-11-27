import type { Texts } from "../../../i18n";
import { RSC } from "./resource";

/**
 * 허깅페이스 탭(담당 B): 토큰 입력 · 저장 여부 · 지우기 · 연결 확인(whoami 계정 이름과 권한).
 * API: GET/PUT /settings/huggingface(HfSettingsView), POST /settings/huggingface/verify(HfVerifyResult). 토큰 값은 응답에 없다.
 */
export function HuggingFaceView({ t }: { t: Texts }) {
  return (
    <section aria-labelledby="huggingface-title" className="grid gap-4">
      <h2 id="huggingface-title" className="text-lg font-semibold">{t[RSC.SETTINGS_HUGGINGFACE_TITLE_TEXT]}</h2>
    </section>
  );
}
