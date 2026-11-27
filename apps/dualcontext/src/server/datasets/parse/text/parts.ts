// 큰 글 파일을 부분(part)으로 나누는 순수 로직(TXT · MD 공통). 파일 하나를 통째로 문자열에 쌓지 않으려는 장치다.
// 부분 경계: 마크다운은 코드 펜스 밖의 제목 줄 → 빈 줄 → 줄바꿈 → 글자 위치 순으로 찾고, 글은 빈 줄부터 찾는다.
// 같은 내용이면 같은 경계(빌드 재개 · 다시 동기화의 docId 가 안정적이다). 경계는 [partChars/2, partChars] 안에서 가장 뒤.

/** 부분 하나의 출발 크기(글자). 이보다 작은 파일은 문서 하나다. */
export const textPartChars = 1_000_000;

/** buffer 의 앞 partChars 안에서 자를 위치(그 위치 앞까지가 한 부분). */
export function cutPoint(buffer: string, partChars: number, markdown: boolean): number {
  const low = Math.floor(partChars / 2);
  const window = buffer.slice(0, partChars);
  // 코드 펜스 줄의 시작 위치(한 번만 센다). 어떤 위치 앞의 펜스 수가 홀수면 그 위치는 펜스 안이다.
  const fences = markdown ? [...window.matchAll(/^(```|~~~)/gm)].map((match) => match.index) : [];
  const fenceOpenAt = (at: number) => {
    let lo = 0;
    let hi = fences.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((fences[mid] as number) < at) lo = mid + 1;
      else hi = mid;
    }
    return lo % 2 === 1;
  };
  if (markdown) {
    for (let at = window.lastIndexOf("\n#"); at >= low; at = window.lastIndexOf("\n#", at - 1)) {
      if (/^#{1,6}(\s|$)/.test(window.slice(at + 1, at + 8)) && !fenceOpenAt(at)) return at + 1;
    }
  }
  for (const separator of ["\n\n", "\n"]) {
    for (let at = window.lastIndexOf(separator); at >= low; at = window.lastIndexOf(separator, at - 1)) {
      if (!fenceOpenAt(at)) return at + separator.length;
    }
  }
  // 줄바꿈이 없으면 글자 위치에서 자르되 서로게이트 쌍은 가르지 않는다.
  const code = buffer.charCodeAt(partChars - 1);
  return code >= 0xd800 && code <= 0xdbff ? partChars - 1 : partChars;
}

/** 글 조각을 부분으로 묶어 내놓는다. 빈 파일은 아무것도 내놓지 않는다. */
export async function* textParts(chunks: AsyncIterable<string>, markdown: boolean, partChars: number = textPartChars): AsyncGenerator<string> {
  let buffer = "";
  for await (const chunk of chunks) {
    buffer += chunk;
    while (buffer.length > partChars) {
      const cut = cutPoint(buffer, partChars, markdown);
      yield buffer.slice(0, cut);
      buffer = buffer.slice(cut);
    }
  }
  if (buffer.trim() !== "") yield buffer;
}
