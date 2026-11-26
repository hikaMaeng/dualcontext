/** 모델 라이터가 실패해 기본 조립으로 대체했음을 알리는 줄의 시작. 크기 맞춤(fit)은 이 줄을 지키고, 인용 범위(quotableText)는 이 줄을 틀로 본다. */
export const writerFailureMark = "[라이터 LLM 호출 실패";

/** 표지 한 줄. 이유의 줄바꿈은 지운다(표지는 한 줄이어야 줄 단위로 지켜진다). */
export const writerFailureNotice = (reason: string): string => `${writerFailureMark}: ${reason.replace(/\s+/g, " ").slice(0, 120)} - 기본 조립으로 대체]`;
