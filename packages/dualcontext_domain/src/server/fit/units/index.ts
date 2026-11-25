/** 덜어내기의 단위: 머리글 한 줄 또는 빈 줄로 나뉜 단락. level 은 머리글의 단계(단락은 0). */
export type Unit = { text: string; level: number };

export function splitUnits(text: string): Unit[] {
  const units: Unit[] = [];
  let paragraph: string[] = [];
  const flush = () => {
    const body = paragraph.join("\n").trim();
    if (body !== "") units.push({ text: body, level: 0 });
    paragraph = [];
  };
  for (const line of text.split("\n")) {
    const heading = /^(#{1,6}) /.exec(line);
    if (heading) {
      flush();
      units.push({ text: line.trim(), level: heading[1].length });
    } else if (line.trim() === "") flush();
    else paragraph.push(line);
  }
  flush();
  return units;
}

export const joinUnits = (units: Unit[]) => units.map((unit) => unit.text).join("\n\n");

/**
 * limit 토큰을 넘는 단락을 더 잘게 나눈다: 줄 → 문장 → 글자 수. 한 덩어리짜리 긴 자료도 일부를 남길 수 있게 한다.
 */
export function shrinkUnits(units: Unit[], limit: number, count: (text: string) => number): Unit[] {
  const pieces = (text: string): string[] => {
    const size = count(text);
    if (size <= limit) return [text];
    for (const separator of [/\n/, /(?<=[.!?。]) /]) {
      const parts = text.split(separator).filter((part) => part.trim() !== "");
      if (parts.length > 1) return parts.flatMap(pieces);
    }
    const chars = Math.max(1, Math.floor((text.length * limit) / size));
    const out: string[] = [];
    for (let start = 0; start < text.length; start += chars) out.push(text.slice(start, start + chars));
    // 어림이 빗나가 나뉘지 않으면 그대로 둔다(고르는 쪽이 넣지 않는다).
    return out.length > 1 ? out.flatMap(pieces) : out;
  };
  return units.flatMap((unit) => (unit.level > 0 ? [unit] : pieces(unit.text).map((text) => ({ text, level: 0 }))));
}
