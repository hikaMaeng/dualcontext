import { AsyncLocalStorage } from "node:async_hooks";
import type { UsageStage } from "dualcontext_domain/common";
import type { Ledger } from "../ledger/index.js";

/**
 * 지금 하는 일의 계측 꼬리표. 호출 인자로 넘기지 않고 비동기 문맥에 싣는다: 모델 클라이언트가 요청을 **접수할 때** 읽는다.
 * 키: 비동기 호출 사슬. 수명: withUsage 로 감싼 작업과 거기서 시작한 비동기 작업. 상한: 사슬마다 객체 하나. 비우는 쪽: 사슬이 끝나면 함께.
 * 작업 큐는 접수한 쪽의 문맥에서 일을 돌려야 한다(queue/ 가 보장한다).
 */
export type UsageScope = { ledger?: Ledger; node?: string; stage?: UsageStage; researcher?: string; /** 조사원 라우터의 모델 호출에 붙는 갈래(그룹 또는 개별 조사원) 이름. */ router?: string };

const storage = new AsyncLocalStorage<UsageScope>();

export const usageScope = (): UsageScope => storage.getStore() ?? {};

/** 지금 꼬리표에 patch 를 덮어 work 를 돌린다. */
export const withUsage = <T>(patch: UsageScope, work: () => T): T => storage.run({ ...usageScope(), ...patch }, work);
