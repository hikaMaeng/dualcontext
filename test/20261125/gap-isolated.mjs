// 격리 시험 인스턴스를 설정한다: 가짜 모델 서버 연결 + 폴더 조사원 하나. 실사용 배포(18081)에는 쓰지 않는다.
// 사용: node test/20261125/gap-isolated.mjs http://127.0.0.1:18199
const base = `${process.argv[2]}/api/admin`;
if (base.includes(":18081")) throw new Error("실사용 배포에는 실행하지 않는다");
const call = async (method, path, body) => {
  const response = await fetch(base + path, { method, headers: { "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${path} ${response.status} ${text.slice(0, 400)}`);
  return text ? JSON.parse(text) : null;
};
const endpoint = { baseUrl: "http://host.docker.internal:18198/v1", model: "stub" };
console.log(await call("PUT", "/ai-server", { embedding: endpoint, chat: endpoint }));
const list = await call("GET", "/researchers");
for (const researcher of list.researchers ?? list) console.log("seed", researcher.id, researcher.name);
const created = await call("POST", "/researchers", { name: "시험 보증 문서", description: "시험 보증 문서: 장비의 보증 기간과 보증 조건", keywords: ["보증"], type: "folder", config: { path: "gapdocs", topK: 3 }, enabled: true, procedureIds: [] });
console.log("created", created.id);
