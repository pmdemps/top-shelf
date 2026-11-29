// The rules of a round, shared by the browser and the server.
export type Meta = { agents?: string[]; mode?: string; pour?: string; model?: string; app?: string };
export type Msg = { id: string; thread?: string; author: string; content: string; meta: Meta | null; created_at: string };
export type Step = { agent: string } | { judge: true };

export const lastAsk = (ms: Msg[]) => ms.findLastIndex((m) => m.author === "you");

// What is still owed after the latest question: one reply per agent (two in a debate),
// then the Bartender's verdict in bartender mode.
export function plan(ms: Msg[]): Step[] {
  const i = lastAsk(ms);
  if (i < 0) return [];
  const { agents = [], mode } = ms[i].meta ?? {};
  const after = ms.slice(i + 1);
  const count = (id: string) => after.filter((m) => m.author === id).length;
  const steps: Step[] = [];
  for (let pass = 0; pass < (mode === "debate" ? 2 : 1); pass++)
    for (const a of agents) if (count(a) <= pass) steps.push({ agent: a });
  if (mode === "bartender" && agents.length && !after.some((m) => m.author === "bartender")) steps.push({ judge: true });
  return steps;
}
