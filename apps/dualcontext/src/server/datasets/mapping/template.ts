// `{컬럼}` 템플릿 채우기(순수 로직). `{{` `}}` 는 중괄호 글자. 열 이름에 점이 있으면 그대로 먼저 찾고, 없으면 `a.b` 를 중첩 경로로 따라간다.

/** 값 하나를 글로: 없음 → 빈 글, 원시 값 → String, 객체 · 배열 → JSON. */
export function valueText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function lookup(values: Record<string, unknown>, name: string): unknown {
  if (Object.hasOwn(values, name)) return values[name];
  let current: unknown = values;
  for (const part of name.split(".")) {
    if (typeof current !== "object" || current === null || !Object.hasOwn(current, part)) return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

/** `{컬럼}` 을 행의 값으로 채운다. 없는 열은 빈 글, 객체 · 배열은 JSON 글. `{{` `}}` 는 중괄호 글자. */
export function renderTemplate(template: string, values: Record<string, unknown>): string {
  return template.replace(/\{\{|\}\}|\{([^{}]*)\}/g, (whole, name: string | undefined) => {
    if (whole === "{{") return "{";
    if (whole === "}}") return "}";
    return valueText(lookup(values, (name as string).trim()));
  });
}
