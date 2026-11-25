/**
 * Qwen 계열 바이트 수준 BPE 의 사전 분리. 자산 머리의 `pattern`(Rust 정규식)을 그대로 옮긴 것이다.
 * Rust 의 `\s` 는 유니코드 White_Space 라서 JS 의 `\s`(U+FEFF 포함 · U+0085 제외) 대신 `\p{White_Space}` 를 쓰고,
 * `(?i:…)` 는 글자 집합으로 풀었다(U+017F ſ 는 대소문자 무시에서 s 와 같다).
 */
export const piecePattern =
  /'(?:[sSdDmMtTſ]|[rR][eE]|[vV][eE]|[lL][lL])|[^\r\n\p{L}\p{N}]?[\p{L}\p{M}]+|\p{N}| ?[^\p{White_Space}\p{L}\p{M}\p{N}]+[\r\n]*|\p{White_Space}*[\r\n]+|\p{White_Space}+(?!\P{White_Space})|\p{White_Space}+/gu;

/** 조각 사이에 빠지는 글자는 없다(모든 글자가 어느 한 갈래에 걸린다). */
export const splitPieces = (text: string): string[] => text.match(piecePattern) ?? [];
