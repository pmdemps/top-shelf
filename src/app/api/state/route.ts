import { connection } from "next/server";
import { guard } from "@/lib/http";
import { barState } from "@/lib/pour";

export async function GET() {
  await connection(); // read at request time, never cached at build
  return guard(barState);
}
