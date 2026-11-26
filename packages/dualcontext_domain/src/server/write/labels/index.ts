import type { Material, Researcher } from "../../../common/index.js";

/** 자료 하나의 출처 번호(`R<조사원id>-<순번>`). */
export type SourceLabeler = (researcher: Researcher, material: Material) => string;

/**
 * 출처 번호표. 같은 조사원의 같은 자료(제목 + 본문)는 같은 번호, 다른 자료는 다른 번호다. 순번은 조사원마다 처음 본 순서로 1부터다.
 * 라이터를 여러 번 부르는 실행(계획 모드의 아이템 · 보강 라운드 · 쌍별 호출)이 번호표 하나를 함께 써야 번호가 겹치지 않는다.
 * 상태: 키 (조사원 id, 제목 + 본문) · 범위와 수명 번호표를 만든 쪽(앱은 실행 하나) · 크기 그 실행에서 라이터에 실린 서로 다른 자료 수 · 지우는 이는 없고 실행과 함께 버려진다.
 */
export function createSourceLabeler(): SourceLabeler {
  const seen = new Map<number, Map<string, number>>();
  return (researcher, material) => {
    const numbers = seen.get(researcher.id) ?? new Map<string, number>();
    seen.set(researcher.id, numbers);
    const key = JSON.stringify([material.title, material.text]);
    const index = numbers.get(key) ?? numbers.size + 1;
    numbers.set(key, index);
    return `R${researcher.id}-${index}`;
  };
}
