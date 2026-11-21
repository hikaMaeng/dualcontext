import express from "express";
import type pg from "pg";
import { z } from "zod";
import type { RouterInstance, StageConfig } from "dualcontext_domain/common";
import { stageSchema } from "../../routing/config/schema.js";

const body = z.object({ name: z.string().trim().min(1), stage: stageSchema });

type Row = { id: number; name: string; stage: StageConfig; groups: string[] };

/** 라우터 인스턴스와 그것을 쓰는 그룹 이름들. */
async function list(pool: pg.Pool): Promise<(RouterInstance & { groups: string[] })[]> {
  const { rows } = await pool.query<Row>(
    `select r.id, r.name, r.stage, coalesce((select array_agg(g.name order by g.id) from researcher_groups g where g.router_id = r.id or g.procedure_router_id = r.id), '{}') as groups from routers r order by r.id`
  );
  return rows;
}

const duplicate = (error: unknown) => (error as { code?: string }).code === "23505";

/**
 * 라우터 인스턴스: 이름 붙은 조사원 선택 파이프라인. 여러 개를 만들고, 조사원 그룹에 할당해서 쓴다.
 * 그룹이 쓰는 라우터는 지울 수 없다(409).
 */
export function routersRouter(pool: pg.Pool) {
  const router = express.Router();

  router.get("/routers", async (_request, response) => {
    response.json(await list(pool));
  });

  router.post("/routers", async (request, response) => {
    const parsed = body.safeParse(request.body);
    if (!parsed.success) return void response.status(400).json({ error: parsed.error.message });
    try {
      const { rows } = await pool.query<{ id: number }>(`insert into routers (name, stage) values ($1, $2) returning id`, [parsed.data.name, JSON.stringify(parsed.data.stage)]);
      response.status(201).json((await list(pool)).find((entry) => entry.id === rows[0].id));
    } catch (error) {
      if (!duplicate(error)) throw error;
      response.status(409).json({ error: "router name already exists" });
    }
  });

  router.put("/routers/:id", async (request, response) => {
    const parsed = body.safeParse(request.body);
    if (!parsed.success) return void response.status(400).json({ error: parsed.error.message });
    const id = Number(request.params.id);
    try {
      const { rowCount } = await pool.query(`update routers set name = $1, stage = $2 where id = $3`, [parsed.data.name, JSON.stringify(parsed.data.stage), id]);
      if (rowCount === 0) return void response.status(404).json({ error: "not found" });
    } catch (error) {
      if (!duplicate(error)) throw error;
      return void response.status(409).json({ error: "router name already exists" });
    }
    response.json((await list(pool)).find((entry) => entry.id === id));
  });

  router.delete("/routers/:id", async (request, response) => {
    const id = Number(request.params.id);
    const { rows } = await pool.query<{ used: number }>(`select count(*)::int as used from researcher_groups where router_id = $1 or procedure_router_id = $1`, [id]);
    if (rows[0].used > 0) return void response.status(409).json({ error: "router is assigned to a researcher group" });
    await pool.query(`delete from routers where id = $1`, [id]);
    response.status(204).end();
  });

  return router;
}
