export const ROLE_LABEL: Record<string, string> = {
  manager: "מנהל/ת", sales: "מכירות", deputy: "ממלא/ת מקום", production_lead: "מוביל/ת ייצור",
  operator: "מפעיל/ה", warehouse: "מחסן ושילוח", quality: "איכות", finance: "כספים", user_admin: "ניהול הרשאות", tv: "לוח TV",
};
export const SOURCE_LABEL: Record<string, string> = { website: "אתר", email: "מייל", whatsapp: "WhatsApp", phone: "טלפון", manual: "ידני" };
export const MATCH_LABEL: Record<string, string> = { exact: "התאמה מלאה", suspected: "חשד לכפילות", none: "ללא התאמה" };
export const RULE_LABEL: Record<string, string> = { business_id: "ח.פ.", phone: "טלפון", email: "אימייל" };
export const ERROR_LABEL: Record<string, string> = {
  FORBIDDEN: "אין הרשאה לפעולה זו.", INVALID_TRANSITION: "מעבר הסטטוס אינו אפשרי מהמצב הנוכחי.",
  CUSTOMER_SEARCH_REQUIRED: "לפני הסמכה יש לחפש לקוח קיים או לקשר לקוח.", DIFFERENT_PRIORITY_CUSTOMERS: "לא ניתן למזג שני לקוחות Priority שונים. נשלחה התראה למנהל.",
  INVALID_OWNER: "לא ניתן לשייך למשתמש זה.", INVALID_DEPUTY: "יש לבחור ממלא/ת מקום פעיל/ה.", ABSENCE_ACTIVE: "כבר מוגדרת היעדרות פעילה.",
  NO_ACTIVE_ABSENCE: "אין היעדרות פעילה.", END_IN_PAST: "מועד הסיום חייב להיות בעתיד.", ALREADY_DONE: "המשימה כבר הושלמה.", NOT_FOUND: "הרשומה לא נמצאה.", ALREADY_MERGED: "הפנייה כבר מוזגה.", SAME_LEAD: "לא ניתן למזג פנייה לעצמה.", EMPTY: "יש למלא תוכן.",
};
export const fmtDate = (d: Date | string | null | undefined) =>
  d ? new Intl.DateTimeFormat("he-IL", { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Jerusalem" }).format(new Date(d)) : "—";
