/** Public identity of this instance. The host registry owns project allocation. */
export type ProjectIdentity = { id: string; name: string };

export function readProjectIdentity(env: NodeJS.ProcessEnv = process.env): ProjectIdentity {
  const id = env.DUALCONTEXT_PROJECT_ID ?? "dualcontext";
  const name = (env.DUALCONTEXT_PROJECT_NAME ?? "DualContext").trim();
  if (!/^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/.test(id)) throw new Error("Invalid DUALCONTEXT_PROJECT_ID");
  if (!name || name.length > 80 || /[\x00-\x1f\x7f]/.test(name)) throw new Error("Invalid DUALCONTEXT_PROJECT_NAME");
  return { id, name };
}
