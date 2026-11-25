import type { RunUsage } from "dualcontext_domain/common";
import type { Queryable } from "../writer/index.js";

/**
 * 실행의 토큰 장부를 usage 열에 적는 저장기. 장부는 **최신 상태 표본**이다: touch 는 바뀌었다는 표시만 하고,
 * 주기(기본 1초)마다 그 시점의 장부를 직렬화해 쓴다. 쓰기는 한 번에 하나씩이고 실패는 실행을 멈추지 않는다(다음 표본이 다시 쓴다).
 * 키: runId(실행 하나당 저장기 하나). 수명: startRun 부터 종료 정리까지. 상한: 대기는 표시 하나.
 * settle 은 남은 표본을 지금 쓰고 저장기를 닫는다(뒤의 touch 는 무시). 실행이 running 일 때만 쓴다.
 */
export function createUsageSaver(writer: Queryable, runId: number, read: () => RunUsage, onSaved: () => Promise<void>, intervalMs = 1000) {
  let dirty = false;
  let closed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let writing: Promise<void> | null = null;
  const writeNow = async () => {
    if (!dirty) return;
    dirty = false;
    try {
      await writer.query(`update augment_runs set usage = $2 where id = $1 and status = 'running'`, [runId, JSON.stringify(read())]);
      await onSaved();
    } catch {
      dirty = true;
    }
  };
  const schedule = () => {
    if (timer !== undefined || writing !== null || closed) return;
    timer = setTimeout(() => {
      timer = undefined;
      writing = writeNow().finally(() => {
        writing = null;
        if (dirty) schedule();
      });
    }, intervalMs);
    timer.unref();
  };
  return {
    touch: () => {
      if (closed) return;
      dirty = true;
      schedule();
    },
    async settle() {
      closed = true;
      clearTimeout(timer);
      timer = undefined;
      while (writing !== null) await writing;
      await writeNow();
    }
  };
}
