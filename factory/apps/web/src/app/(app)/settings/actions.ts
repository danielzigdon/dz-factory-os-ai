"use server";
import { revalidatePath } from "next/cache";
import type { BusinessDay } from "@yc/domain";
import { requireActor } from "@/lib/session";
import { authorize } from "@/server/actor";
import { HttpError } from "@/server/errors";
import { requireReauthentication } from "@/server/reauth";
import { addHoliday, removeHoliday, saveBusinessDays, updateSetting } from "@/server/settings-admin";

export type SettingsResult = { error?: string; ok?: boolean };
const s = (fd: FormData, k: string) => String(fd.get(k) ?? "");
const n = (fd: FormData, k: string) => Number(s(fd, k));

// LOCAL-04: every change needs settings:write and a fresh code (A-02 step-up).
async function guarded(fd: FormData, fn: (a: Awaited<ReturnType<typeof requireActor>>) => Promise<unknown>): Promise<SettingsResult> {
  const a = await requireActor();
  try {
    authorize(a, "settings", "write");
    await requireReauthentication(a, s(fd, "reauthCode"), "settings.update");
    await fn(a);
  } catch (e) {
    if (e instanceof HttpError) return { error: e.code };
    throw e;
  }
  revalidatePath("/settings");
  return { ok: true };
}

export async function updateSettingAction(_: SettingsResult, fd: FormData) {
  return guarded(fd, (a) => updateSetting(a, s(fd, "key"), s(fd, "value"), n(fd, "version")));
}
export async function saveDaysAction(_: SettingsResult, fd: FormData) {
  const days: BusinessDay[] = [];
  for (let weekday = 0; weekday < 7; weekday++) {
    if (fd.get(`on-${weekday}`) === "on") days.push({ weekday, start: s(fd, `start-${weekday}`), end: s(fd, `end-${weekday}`) });
  }
  return guarded(fd, (a) => saveBusinessDays(a, days, n(fd, "version")));
}
export async function addHolidayAction(_: SettingsResult, fd: FormData) {
  return guarded(fd, (a) => addHoliday(a, s(fd, "date"), s(fd, "name"), n(fd, "version")));
}
export async function removeHolidayAction(_: SettingsResult, fd: FormData) {
  return guarded(fd, (a) => removeHoliday(a, s(fd, "date"), n(fd, "version")));
}
