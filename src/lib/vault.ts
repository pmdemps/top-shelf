// Keys are encrypted (AES-256-GCM, keyed from HUB_SECRET) before they touch the database.
const enc = new TextEncoder();
const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64url");

async function key() {
  const secret = process.env.HUB_SECRET;
  if (!secret) throw new Error("HUB_SECRET is not set, so keys can't be stored safely.");
  const raw = await crypto.subtle.digest("SHA-256", enc.encode(`top-shelf:vault:${secret}`));
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function seal(text: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await key(), enc.encode(text));
  return `v1.${b64(iv)}.${b64(new Uint8Array(ct))}`;
}

export async function unseal(sealed: string) {
  const [v, iv, ct] = sealed.split(".");
  if (v !== "v1" || !iv || !ct) throw new Error("Stored key is unreadable.");
  const pt = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: Buffer.from(iv, "base64url") },
    await key(),
    Buffer.from(ct, "base64url"),
  );
  return new TextDecoder().decode(pt);
}
