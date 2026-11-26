import { runNodeKey, type FitKind } from "dualcontext_domain/common";
import { fitText, frameTexts } from "dualcontext_domain/server";
import type { ModelClient } from "../model/index.js";
import type { RunBudget } from "../budget/index.js";
import { recordModel, type NodeSink } from "../plan/calls/index.js";
import { countTokens } from "../tokens/counter/index.js";
import { withUsage } from "../tokens/scope/index.js";

export type FitContext = { model: ModelClient; budget: RunBudget; onNode?: NodeSink };

export type FitArgs = {
  /** 계측 · 보고의 노드 키. */
  node: string;
  kind: FitKind;
  text: string;
  /** 토큰 상한. */
  cap: number;
  /** 이 글이 답해야 하는 질의(질의에 닿는 표기를 먼저 지킨다). */
  query: string;
  /** 상한을 넘을 때만 먼저 적용하는 결정적 축소. */
  reduce?: (text: string) => string;
  /** 축약 호출 기록을 붙일 노드 문서의 키(없으면 node). */
  docKey?: string;
};

/**
 * 글을 상한에 맞춰 돌려준다(도메인의 fitText 에 모델과 토크나이저를 꽂는다).
 * 상한 안이면 아무것도 기록하지 않고(최종 맞춤 제외) 그대로 돌려준다. 손댔으면 보고를 예산 기록에 남기고, 축약 호출은 노드 문서의 fitCalls 에 남긴다.
 * 축약 호출의 토큰은 그 노드의 「fit」 단계로 장부에 적힌다.
 */
export async function fitOutput({ model, budget, onNode }: FitContext, args: FitArgs): Promise<string> {
  const rec = recordModel(model, "fit");
  const result = await withUsage({ node: args.node, stage: "fit" }, () =>
    fitText(
      { text: args.text, cap: args.cap, query: args.query, ...(budget.limits ? { inputLimit: Math.max(args.cap, budget.limits.input - budget.limits.frame - Math.min(args.cap, budget.limits.node)) } : {}), frames: frameTexts(), ...(args.reduce ? { reduce: args.reduce } : {}) },
      { count: countTokens, compress: (prompt) => rec.model.chat(prompt) }
    )
  );
  const { text, ...report } = result;
  if (result.method !== "as-is" || args.kind === "final") budget.record({ node: args.node, kind: args.kind, ...report });
  const calls = rec.calls();
  if (calls.length > 0) onNode?.(args.docKey ?? args.node, { fitCalls: calls });
  return text;
}

/** 크기 인자의 최종 맞춤에 쓰는 노드 키. */
export const finalNode = runNodeKey.fit;
