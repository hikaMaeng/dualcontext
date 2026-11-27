// 남은 디스크 검사(담당 C): 업로드 저장 전, 빌드 시작 전(담당 D 가 같은 함수를 쓸 수 있다). 데이터 볼륨에는 DB(pgdata)도 있어
// 볼륨을 가득 채우면 DB 가 멈춘다. 그래서 필요한 바이트에 더해 여유(reserve)를 늘 남긴다.
import { statfs } from "node:fs/promises";
import { SourceError } from "../errors/index.js";

/** 늘 남겨 둘 여유(바이트). 출발값이며 측정값이 아니다. */
export const minFreeBytes = 512 * 1024 * 1024;

/** dir 이 있는 파일 시스템에서 이 프로세스가 쓸 수 있는 바이트. */
export async function freeBytes(dir: string): Promise<number> {
  const stats = await statfs(dir);
  return Number(stats.bavail) * Number(stats.bsize);
}

/** neededBytes 를 쓰고도 reserve 가 남는지 확인한다. 아니면 SourceError(insufficient-storage, 507). */
export async function ensureFreeSpace(dir: string, neededBytes: number, reserve: number = minFreeBytes): Promise<void> {
  const free = await freeBytes(dir);
  if (free < neededBytes + reserve) {
    throw new SourceError("insufficient-storage", 507, `not enough disk space: ${free} bytes free, need ${neededBytes} + ${reserve} reserve`);
  }
}
