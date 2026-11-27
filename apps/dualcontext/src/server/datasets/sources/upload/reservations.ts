// 진행 중 업로드의 동시 수 제한과 디스크 바이트 예약(M4). 여러 업로드가 동시에 「남은 디스크 ≥ 내 크기 + 여유」만 보고 들어오면
// 각각은 통과해도 합쳐서 볼륨(pgdata 가 같이 있는)을 채운다. 그래서 다른 업로드가 아직 쓰지 않은 바이트(예약 − 쓴 것)를 내 필요량에 더해 검사한다.
import { UploadsBusy } from "../errors/index.js";

export type Reservation = {
  /** 이 업로드가 쓸 수 있는 최대 바이트(Content-Length, 없으면 파일 상한). */
  readonly reserved: number;
  /** 지금까지 쓴 바이트(저장 스트림이 늘린다). */
  written: number;
};

/** 동시 업로드 수 기본값(출발값). DUALCONTEXT_UPLOAD_CONCURRENCY 로 바꾼다(1~64). */
export const defaultMaxConcurrentUploads = 4;

export function maxConcurrentUploads(env: NodeJS.ProcessEnv = process.env): number {
  const value = Number.parseInt(env.DUALCONTEXT_UPLOAD_CONCURRENCY ?? "", 10);
  return Number.isInteger(value) && value >= 1 && value <= 64 ? value : defaultMaxConcurrentUploads;
}

/**
 * 진행 중 업로드. 키 = 업로드 호출 하나(호출마다 새 객체), 범위 = 프로세스, 수명 = saveUpload 한 번(시작 ~ finally),
 * 상한 = maxConcurrentUploads 개(넘는 요청은 넣지 않고 429), 비우는 쪽 = saveUpload 의 finally(release).
 */
const active = new Set<Reservation>();

/** 자리를 잡는다. 동시 수 상한이면 UploadsBusy(429 too-many-uploads). */
export function reserveUpload(bytes: number, limit: number = maxConcurrentUploads()): Reservation {
  if (active.size >= limit) throw new UploadsBusy(`at most ${limit} uploads can run at the same time`);
  const reservation: Reservation = { reserved: Math.max(0, bytes), written: 0 };
  active.add(reservation);
  return reservation;
}

/** 다른 진행 중 업로드가 아직 쓰지 않은 예약 바이트의 합. */
export function outstandingBytes(except?: Reservation): number {
  let sum = 0;
  for (const reservation of active) if (reservation !== except) sum += Math.max(0, reservation.reserved - reservation.written);
  return sum;
}

export function releaseUpload(reservation: Reservation): void {
  active.delete(reservation);
}

/** 시험용: 진행 중 수. */
export const activeUploads = (): number => active.size;
