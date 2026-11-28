import { act } from "@/lib/bar";
import { getMessages, getThread } from "@/lib/db";
import { guard } from "@/lib/http";

export const maxDuration = 300;

export async function GET(req: Request) {
  const id = new URL(req.url).searchParams.get("thread");
  return guard(async () => (id ? { thread: await getThread(id), messages: await getMessages(id) } : { thread: null, messages: [] }));
}

export async function POST(req: Request) {
  const b = await req.json();
  return guard(() => act(b));
}
