// JSON 레코드 배열 스캐너(순수 로직): 글 조각을 한 번 훑어 「레코드 배열」의 원소 글을 하나씩 잘라 JSON.parse 한다.
// 레코드 배열 = 최상위 배열, 또는 최상위 객체에서 값이 배열인 첫 속성(`{"data": [...]}` 꼴). 배열 뒤의 나머지는 읽지 않는다.
// 메모리: 원소 하나 크기만큼만 쌓는다. 레코드 배열을 찾기 전(최상위 객체의 앞부분)은 대체 경로를 위해 쌓되 상한을 둔다.
// 레코드 배열이 없으면(객체 하나 · 원시 값) 전체를 값 하나로 내놓는다.

/** 원소 하나 · 레코드 배열 앞부분의 상한(글자). */
export const maxJsonValueChars = 64 * 1024 * 1024;

function isSpace(code: number): boolean {
  return code === 32 || code === 10 || code === 13 || code === 9;
}

export async function* scanJsonRecords(chunks: AsyncIterable<string>, maxChars: number = maxJsonValueChars): AsyncGenerator<unknown> {
  /** 열린 괄호들('{' · '['). */
  const stack: string[] = [];
  let inString = false;
  let escape = false;
  let mode: "seek" | "array" | "done" = "seek";
  /** 레코드 배열 안에 있을 때의 stack 길이. */
  let arrayDepth = 0;
  /** 최상위 객체에서 ':' 뒤 값의 시작을 기다리는 중. */
  let awaitingValue = false;
  /** 레코드 배열을 찾기 전까지의 글(대체 경로: 레코드 배열이 없으면 전체가 값 하나). */
  const head: string[] = [];
  let headChars = 0;
  /** 지금 자르고 있는 원소의 앞 조각들(조각 경계를 넘는 원소). null 이면 원소 밖. */
  let parts: string[] | null = null;
  let partChars = 0;

  for await (const chunk of chunks) {
    if (mode === "done") continue;
    if (mode === "seek") {
      head.push(chunk);
      headChars += chunk.length;
      if (headChars > maxChars) throw new Error(`JSON value before the record array is larger than ${maxChars} characters`);
    }
    const ready: string[] = [];
    let from = 0;
    const finish = (end: number) => {
      ready.push((parts as string[]).join("") + chunk.slice(from, end));
      parts = null;
      partChars = 0;
    };
    for (let i = 0; i < chunk.length && mode !== "done"; i += 1) {
      const code = chunk.charCodeAt(i);
      if (inString) {
        if (escape) escape = false;
        else if (code === 92) escape = true;
        else if (code === 34) inString = false;
        continue;
      }
      if (isSpace(code)) continue;
      const char = chunk[i] as string;
      if (mode === "array" && parts === null && stack.length === arrayDepth && char !== "," && char !== "]") {
        parts = [];
        from = i;
      }
      switch (char) {
        case '"':
          inString = true;
          if (stack.length === 1) awaitingValue = false;
          break;
        case "{":
        case "[": {
          const opensRecords = mode === "seek" && char === "[" && (stack.length === 0 || (stack.length === 1 && stack[0] === "{" && awaitingValue));
          stack.push(char);
          awaitingValue = false;
          if (opensRecords) {
            mode = "array";
            arrayDepth = stack.length;
            head.length = 0;
            headChars = 0;
          }
          break;
        }
        case "}":
        case "]":
          if (mode === "array" && stack.length === arrayDepth) {
            // 레코드 배열이 닫힘: 원시 값 원소가 열려 있으면 여기서 끝난다.
            if (parts !== null) finish(i);
            stack.pop();
            mode = "done";
            break;
          }
          stack.pop();
          if (mode === "array" && parts !== null && stack.length === arrayDepth) finish(i + 1);
          break;
        case ",":
          if (mode === "array" && parts !== null && stack.length === arrayDepth) finish(i);
          if (stack.length === 1) awaitingValue = false;
          break;
        case ":":
          if (stack.length === 1 && stack[0] === "{") awaitingValue = true;
          break;
        default:
          if (stack.length === 1) awaitingValue = false;
      }
    }
    if (parts !== null) {
      const rest = chunk.slice(from);
      (parts as string[]).push(rest);
      partChars += rest.length;
      if (partChars > maxChars) throw new Error(`JSON record larger than ${maxChars} characters`);
    }
    for (const text of ready) yield JSON.parse(text);
  }
  if (inString || (mode === "array" && stack.length >= arrayDepth)) throw new Error("unexpected end of JSON input");
  if (mode === "seek") {
    const whole = head.join("").trim();
    if (whole !== "") yield JSON.parse(whole);
  }
}
