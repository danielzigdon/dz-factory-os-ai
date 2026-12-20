import { notFound } from "next/navigation";
import { grantFor } from "@yc/domain";
import { requireActor } from "@/lib/session";
import { assistantEnabled, assistantOptions } from "@/server/assistant";
import { Card } from "@/components/ui";
import { AssistantForm } from "./view";

export default async function AssistantPage() {
  const actor = await requireActor();
  if (!grantFor(actor.role, "assistant", "read")) notFound();
  const enabled = await assistantEnabled();
  const options = enabled ? await assistantOptions(actor) : null;
  return <div className="space-y-4">
    <h1 className="text-2xl font-bold">עוזרת תפעולית</h1>
    <Card><p className="text-sm text-text-secondary">הדמיה סינתטית לקריאה בלבד. המענה נבנה ממקורות שההרשאה שלך מאפשרת. אין שליחה או שינוי רשומות.</p></Card>
    {options ? <AssistantForm options={options} /> : <p role="status">העוזרת מושבתת בהגדרות.</p>}
  </div>;
}
