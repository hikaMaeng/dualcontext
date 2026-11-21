import express from "express";
import type pg from "pg";
import { z } from "zod";
import type { ResearcherGroup } from "dualcontext_domain/common";
import { defaultGroupId } from "../../routing/groups/index.js";

const body = z.object({ name: z.string().trim().min(1), description: z.string().default(""), routerId: z.number().int(), procedureRouterId: z.number().int().nullable().default(null) });

type Row = ResearcherGroup & { researcherCount: number };

async function list(pool: pg.Pool): Promise<Row[]> {
  const { rows } = await pool.query<Row>(
    `select g.id, g.name, g.description, g.router_id as "routerId", g.procedure_router_id as "procedureRouterId", (select count(*)::int from researchers r where r.group_id = g.id) as "researcherCount" from researcher_groups g order by g.id`
  );
  return rows;
}

/** 외래 키 위반(없는 라우터)과 이름 중복을 400/409 로 옮긴다. */
function problem(error: unknown): { status: number; error: string } | null {
  const code = (error as { code?: string }).code;
  if (code === "23503") return { status: 400, error: "routerId or procedureRouterId does not exist" };
  if (code === "23505") return { status: 409, error: "group name already exists" };
  return null;
}

/**
 * 조사원 그룹: 조사원이 속하는 묶음이자 라우터 인스턴스가 할당되는 단위. 1번(전역)은 기본 그룹이라 지울 수 없고,
 * 소속 조사원이 있는 그룹도 지울 수 없다(409). 조사원의 소속은 조사원 쪽(PUT /researchers/:id 의 groupId)에서 바꾼다.
 */
export function researcherGroupsRouter(pool: pg.Pool) {
  const router = express.Router();

  router.get("/researcher-groups", async (_request, response) => {
    response.json(await list(pool));
  });

  router.post("/researcher-groups", async (request, response) => {
    const parsed = body.safeParse(request.body);
    if (!parsed.success) return void response.status(400).json({ error: parsed.error.message });
    try {
      const { rows } = await pool.query<{ id: number }>(`insert into researcher_groups (name, description, router_id, procedure_router_id) values ($1, $2, $3, $4) returning id`, [parsed.data.name, parsed.data.description, parsed.data.routerId, parsed.data.procedureRouterId]);
      response.status(201).json((await list(pool)).find((entry) => entry.id === rows[0].id));
    } catch (error) {
      const known = problem(error);
      if (!known) throw error;
      response.status(known.status).json({ error: known.error });
    }
  });

  router.put("/researcher-groups/:id", async (request, response) => {
    const parsed = body.safeParse(request.body);
    if (!parsed.success) return void response.status(400).json({ error: parsed.error.message });
    const id = Number(request.params.id);
    try {
      const { rowCount } = await pool.query(`update researcher_groups set name = $1, description = $2, router_id = $3, procedure_router_id = $4 where id = $5`, [parsed.data.name, parsed.data.description, parsed.data.routerId, parsed.data.procedureRouterId, id]);
      if (rowCount === 0) return void response.status(404).json({ error: "not found" });
    } catch (error) {
      const known = problem(error);
      if (!known) throw error;
      return void response.status(known.status).json({ error: known.error });
    }
    response.json((await list(pool)).find((entry) => entry.id === id));
  });

  router.delete("/researcher-groups/:id", async (request, response) => {
    const id = Number(request.params.id);
    if (id === defaultGroupId) return void response.status(409).json({ error: "the default group cannot be deleted" });
    const { rows } = await pool.query<{ members: number }>(`select count(*)::int as members from researchers where group_id = $1`, [id]);
    if (rows[0].members > 0) return void response.status(409).json({ error: "group still has researchers" });
    await pool.query(`delete from researcher_groups where id = $1`, [id]);
    response.status(204).end();
  });

  return router;
}
