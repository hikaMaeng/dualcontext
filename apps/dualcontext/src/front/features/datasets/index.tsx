import type { Texts } from "../../i18n";
import { RSC } from "./resource";

/**
 * 조사원 폼(타입 「벡터 데이터」 = pgvector)에 끼우는 데이터셋 영역(담당 G). Unsloth Studio 처럼 카드가 위에서 아래로 이어진다:
 * 1 데이터(source/{upload,huggingface,folder,table}) → 2 필드 매핑(mapping) → 3 청킹(chunking) → 4 임베딩(embedding) → 5 만들기(build).
 * 기존 데이터셋을 고르거나 새로 만든다. 고른 결과는 onChange 로 datasetId 하나만 폼에 돌려준다(검색 옵션은 폼의 config 에 남는다).
 * 옛 테이블 조사원(legacyTable)은 표 이름만 읽기 전용으로 보이고, 저장된 컬럼 값은 폼 모델(pgExtra)이 보존한다.
 * API: dualcontext_domain 의 dataset/api.ts 계약(/datasets, /datasets/preview, /dataset-uploads, /dataset-folders, /dataset-tables, /hf/*).
 */
export type DatasetSectionProps = {
  /** 조사원 config.datasetId. 없으면 null. */
  datasetId: number | null;
  /** 옛 테이블 조사원이면 config.table, 아니면 null. */
  legacyTable: string | null;
  onChange: (datasetId: number | null) => void;
  t: Texts;
};

export function DatasetSection({ t }: DatasetSectionProps) {
  return (
    <fieldset data-testid="researcher-dataset" className="grid gap-3 rounded-md border border-line p-3">
      <legend className="px-1 text-sm text-muted">{t[RSC.DATASETS_SECTION_TITLE_TEXT]}</legend>
    </fieldset>
  );
}
