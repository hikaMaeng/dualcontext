// 업로드 파일 이름 정리(순수 로직). 정리된 이름은 디스크 파일 이름이자 문서 id 의 앞부분이다.
// 막는 것: 경로(앞의 폴더 부분은 버린다), 제어 문자, 윈도우 · URL 에 문제인 글자(< > : " | ? * # %), 숨김(앞의 점), 끝의 점 · 공백,
// 윈도우 예약 이름(CON · NUL · COM1 …), 너무 긴 이름(UTF-8 180바이트, 확장자 유지). 빈 이름은 "file".

const reserved = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;
const maxNameBytes = 180;

export function sanitizeFileName(original: string): string {
  const last = original.normalize("NFC").split(/[\\/]/).pop() ?? "";
  let name = last
    .replace(/[\u0000-\u001f\u007f<>:"|?*#%]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[.\s]+/, "")
    .replace(/[.\s]+$/, "");
  const dot = name.lastIndexOf(".");
  let base = dot > 0 ? name.slice(0, dot) : name;
  const extension = dot > 0 ? name.slice(dot) : "";
  // 윈도우는 첫 점 앞부분으로 예약 이름을 판단한다(con.tar.gz 도 예약).
  if (reserved.test(base.split(".")[0] ?? "")) base = `_${base}`;
  if (base === "") base = "file";
  while (Buffer.byteLength(base + extension, "utf8") > maxNameBytes && base.length > 1) base = Array.from(base).slice(0, -1).join("");
  name = base.trimEnd() + extension;
  return name;
}

/** 이미 정리된 이름인가(uploadFiles 가 받는 이름 검사: 정리 결과와 같아야 한다). */
export function isSanitized(name: string): boolean {
  return name !== "" && sanitizeFileName(name) === name;
}
