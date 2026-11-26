import { writerFailureMark } from "../../write/failure/index.js";

/** 같은 표지가 여럿일 때 첫 줄 뒤에 붙는 말. 수를 적지 않는다: 이미 합친 글을 다시 맞추면 줄을 세어서는 알 수 없다. */
const more = " (다른 구간에도 같은 실패가 있다)";

/**
 * 크기를 맞추기 전에 **덜어내면 안 되는 표지 줄**을 본문에서 떼어 낸다. 표지는 자료가 아니라 이 글이 어떻게 만들어졌는지의 사실이라,
 * 점수로 덜어내거나 모델 축약에 맡기면 대체 조립이 정상 결과처럼 보인다.
 * notice = 첫 표지 줄 하나(둘 이상이면 말을 덧붙인다), 없으면 빈 문자열. body = 표지 줄을 모두 뺀 글.
 */
export function splitNotices(text: string): { body: string; notice: string } {
  const lines = text.split("\n");
  const notices = lines.filter((line) => line.startsWith(writerFailureMark));
  if (notices.length === 0) return { body: text, notice: "" };
  const first = notices[0];
  const repeated = notices.length > 1 && !first.endsWith(more);
  return { body: lines.filter((line) => !line.startsWith(writerFailureMark)).join("\n").trim(), notice: repeated ? `${first}${more}` : first };
}
