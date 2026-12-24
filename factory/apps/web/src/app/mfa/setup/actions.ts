"use server";
import { completeEnrolment, startEnrolment } from "@/server/mfa-enrol";
import { HttpError } from "@/server/errors";
import QRCode from "qrcode";

export async function startEnrolmentAction(email: string, password: string) {
  try {
    const r = await startEnrolment(email, password);
    // The QR image is drawn on the server as SVG markup; the secret never leaves this response.
    const qrSvg = await QRCode.toString(r.totpURI, { type: "svg", margin: 1, errorCorrectionLevel: "M" });
    return { ok: true as const, ticket: r.ticket, secret: new URL(r.totpURI).searchParams.get("secret") ?? "", uri: r.totpURI, qrSvg, backupCodes: r.backupCodes };
  } catch (e) {
    if (e instanceof HttpError) return { ok: false as const, error: e.code };
    throw e;
  }
}
export async function completeEnrolmentAction(ticket: string, code: string) {
  try {
    await completeEnrolment(ticket, code.trim());
    return { ok: true as const };
  } catch (e) {
    if (e instanceof HttpError) return { ok: false as const, error: e.code };
    throw e;
  }
}
