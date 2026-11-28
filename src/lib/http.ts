// Small helpers for the API routes.
export class Oops extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function guard(fn: () => Promise<unknown>) {
  try {
    return Response.json(await fn());
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: e instanceof Oops ? e.status : 500 });
  }
}
