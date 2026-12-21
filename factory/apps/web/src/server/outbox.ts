import "server-only";
import { symmetricDecrypt, symmetricEncrypt } from "better-auth/crypto";

const PREFIX = "enc:v1:";
const key = () => {
  const k = process.env.BETTER_AUTH_SECRET;
  if (!k) throw new Error("BETTER_AUTH_SECRET is not set");
  return k;
};

/**
 * LOCAL-02: the synthetic outbox stands in for e-mail. Bodies that carry a secret (a reset link) are sealed, so the
 * database never holds the link in clear. Only a local mail sink or a test can open them.
 */
export async function sealOutbox(text: string) {
  return PREFIX + await symmetricEncrypt({ key: key(), data: text });
}

export async function openOutbox(body: string) {
  return body.startsWith(PREFIX) ? symmetricDecrypt({ key: key(), data: body.slice(PREFIX.length) }) : body;
}
