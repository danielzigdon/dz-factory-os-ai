export const ROLE_LABEL: Record<string, string> = {
  manager: "מנהל/ת", sales: "מכירות", deputy: "ממלא/ת מקום", production_lead: "מוביל/ת ייצור",
  operator: "מפעיל/ה", warehouse: "מחסן ושילוח", quality: "איכות", finance: "כספים", user_admin: "ניהול הרשאות", tv: "לוח TV",
};
export const SOURCE_LABEL: Record<string, string> = { website: "אתר", email: "מייל", whatsapp: "WhatsApp", phone: "טלפון", manual: "ידני" };
export const MATCH_LABEL: Record<string, string> = { exact: "התאמה מלאה", suspected: "חשד לכפילות", none: "ללא התאמה" };
export const RULE_LABEL: Record<string, string> = { business_id: "ח.פ.", phone: "טלפון", email: "אימייל" };
export const ERROR_LABEL: Record<string, string> = {
  IMPORT_TOO_LARGE: "הקובץ גדול מ-2.5MB. אם יש בו תמונות, שמרו עותק בלי תמונות.", NOT_XLSX: "יש להעלות קובץ Excel בפורמט .xlsx.", NO_FILE: "לא נבחר קובץ.", COLUMNS_NOT_FOUND: "לא נמצאו בקובץ העמודות הנדרשות. בדקו את שמות העמודות בשורת הכותרת.", NO_ROWS: "לא נמצאו שורות לייבוא.", TOO_MANY_ROWS: "יותר מדי שורות. אפשר לייבא עד 2,000 שורות בכל פעם.", INVALID_KIND: "יש לבחור מה מייבאים.", ALREADY_APPLIED: "הייבוא הזה כבר נשמר.", STALE_QUANTITY: "הכמות שונתה בינתיים על ידי מישהו אחר. רעננו את המסך.", INVALID_QUANTITY: "כמות לא תקינה.",
  REAUTH_REQUIRED: "נדרש קוד אימות חדש מהאפליקציה.", TOO_MANY_ATTEMPTS: "בוצעו ניסיונות רבים מדי. נסו שוב בעוד כמה דקות.", REAUTH_BUSY: "המערכת עסוקה כרגע. נסו שוב בעוד רגע.",
  FORBIDDEN: "אין הרשאה לפעולה זו.", INVALID_TRANSITION: "מעבר הסטטוס אינו אפשרי מהמצב הנוכחי.",
  CUSTOMER_SEARCH_REQUIRED: "לפני הסמכה יש לחפש לקוח קיים או לקשר לקוח.", DIFFERENT_PRIORITY_CUSTOMERS: "לא ניתן למזג שני לקוחות Priority שונים. נשלחה התראה למנהל.",
  INVALID_OWNER: "לא ניתן לשייך למשתמש זה.", INVALID_DEPUTY: "יש לבחור ממלא/ת מקום פעיל/ה.", ABSENCE_ACTIVE: "כבר מוגדרת היעדרות פעילה.",
  NO_ACTIVE_ABSENCE: "אין היעדרות פעילה.", END_IN_PAST: "מועד הסיום חייב להיות בעתיד.", ALREADY_DONE: "המשימה כבר הושלמה.", NOT_FOUND: "הרשומה לא נמצאה.", BOTH_HAVE_OPPORTUNITIES: "לשתי הפניות יש הזדמנות. יש לסגור אחת מהן לפני מיזוג.",
  OPPORTUNITY_CLOSED: "ההזדמנות סגורה.", READ_ONLY_PRIORITY_QUOTE: "הצעה מ-Priority לקריאה בלבד.", NOT_PENDING: "האישור כבר טופל.", STALE_VERSION: "ההצעה השתנתה מאז שנפתח המסך. רעננו את הדף ובדקו את הגרסה העדכנית.", INVALID_DATE: "תאריך לא תקין.", QUOTE_EXPIRED: "תוקף ההצעה פג. יש ליצור גרסה חדשה עם תאריך תוקף מעודכן.", UNKNOWN_RESULT: "החיבור נקטע ולא ידוע אם הפעולה נשמרה. רעננו את הדף ובדקו את המצב לפני ניסיון חוזר.",
  LOST_REASON_REQUIRED: "יש לבחור סיבת הפסד.", INVALID_QTY: "כמות לא תקינה.", INVALID_SQM: "שטח לא תקין.", INVALID_DISCOUNT: "הנחה לא תקינה.", NO_LINES: "יש להוסיף לפחות שורה אחת.", ALREADY_MERGED: "הפנייה כבר מוזגה.", SAME_LEAD: "לא ניתן למזג פנייה לעצמה.", EMPTY: "יש למלא תוכן.", RETRY_LIMIT: "הגעתם למספר הניסיונות החוזרים המרבי. יש לתקן את הנתון ב-Priority.", RETRY_PENDING: "ניסיון חוזר כבר ממתין לסבב הבא.",
  INVALID_INPUT: "יש לבדוק את השדות.", INVALID_DATES: "תאריך הסיום מוקדם מתאריך ההתחלה.", INVALID_EMAIL: "כתובת אימייל לא תקינה.", INVALID_ROLE: "תפקיד לא תקין.", USER_EXISTS: "כבר קיים משתמש עם כתובת זו.",
  CANNOT_DEACTIVATE_SELF: "לא ניתן להשבית את המשתמש שלך.", STALE_SETTING: "הערך שונה בינתיים על ידי מישהו אחר. רעננו את המסך.", STALE_CALENDAR: "הלוח שונה בינתיים על ידי מישהו אחר. רעננו את המסך.", INVALID_SETTING: "הערך מחוץ לטווח המותר.", UNKNOWN_SETTING: "הגדרה לא מוכרת.", INVALID_CALENDAR: "יש לבחור לפחות יום אחד, ושעת התחלה לפני שעת סיום.", INVALID_HOLIDAY: "יש להזין תאריך תקין ושם.", HOLIDAY_EXISTS: "התאריך כבר מוגדר.", SLA_ORDER: "רמת SLA 2 חייבת להיות ארוכה מרמה 1.", CANNOT_CHANGE_OWN_ROLE: "לא ניתן לשנות את התפקיד שלך.", USER_INACTIVE: "המשתמש מושבת.", ROLE_UNCHANGED: "זה כבר התפקיד הנוכחי.", STALE_ROLE: "התפקיד שונה בינתיים על ידי מישהו אחר. רעננו את המסך.", INVALID_DOCUMENT_ID: "מספר מסמך לא תקין.", DOCUMENT_ALREADY_LINKED: "המסמך כבר מקושר להצעה אחרת.", INVITATION_INVALID: "ההזמנה אינה בתוקף.", WEAK_PASSWORD: "הסיסמה חלשה מדי (לפחות 12 תווים, לא סיסמה נפוצה).", INVALID_LINES: "יש לבדוק את שורות ההצעה: פריט, כמות ושטח חייבים להיות תקינים.",
  FILE_EMPTY: "הקובץ ריק או פגום.", FILE_TOO_LARGE: "הקובץ גדול מ-2MB.", FILE_TYPE_NOT_ALLOWED: "מותר לצרף רק PDF, PNG או JPEG.",
  FILE_TYPE_MISMATCH: "סיומת הקובץ לא תואמת את תוכנו.", FILE_NOT_AVAILABLE: "הקובץ אינו זמין להורדה.", FILE_DELETED: "הקובץ נמחק.",
  ALREADY_UNLINKED: "הקובץ כבר נותק.", NOT_UNLINKED: "הקובץ מקושר.", FILE_REQUIRED: "יש לבחור קובץ.", FILE_REJECTED: "הקובץ נחסם בסריקה ואינו זמין להורדה.",
  REASON_REQUIRED: "יש לכתוב סיבה.",
};
export const fmtDate = (d: Date | string | null | undefined) =>
  d ? new Intl.DateTimeFormat("he-IL", { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Jerusalem" }).format(new Date(d)) : "—";

export const APPROVAL_REASON_LABEL: Record<string, string> = {
  discount: "הנחה מעל 10%", margin: "רווחיות מתחת ל-25%", total: "סכום לפני מע\"מ מעל ₪50,000", cost_confidence: "ודאות עלות לא גבוהה",
};
export const CONFIDENCE_LABEL: Record<string, string> = { high: "ודאות עלות גבוהה", medium: "ודאות עלות בינונית", low: "ודאות עלות נמוכה (שטח משוער)" };
export const COMPLEXITY_LABEL: Record<string, string> = { simple: "פשוט", medium: "בינוני", complex: "מורכב" };
/** Money is integer agorot everywhere. */
export const fmtMoney = (agorot: number | null | undefined) =>
  agorot == null ? "—" : new Intl.NumberFormat("he-IL", { style: "currency", currency: "ILS", minimumFractionDigits: 2 }).format(agorot / 100);
export const ENTITY_LABEL: Record<string, string> = {
  items: "פריטים", customers: "לקוחות", orders: "הזמנות", work_orders: "פקודות עבודה", shipments: "תעודות משלוח", invoices: "חשבוניות", quote_links: "אימות קישור הצעות", quotes: "הצעות Priority",
};
export const RUN_STATUS_LABEL: Record<string, string> = { requested: "ממתין", running: "רץ", ok: "הצליח", partial: "הצליח חלקית", failed: "נכשל" };
export const TRIGGER_LABEL: Record<string, string> = { schedule: "מתוזמן", manual: "ידני", retry: "ניסיון חוזר" };
export const fmtDay = (d: Date | string | null | undefined) =>
  d ? new Intl.DateTimeFormat("he-IL", { dateStyle: "short", timeZone: "Asia/Jerusalem" }).format(new Date(d)) : "—";

export const FILE_STATUS_LABEL: Record<string, string> = { QUARANTINE: "בהסגר לסריקה", CLEAN: "נסרק, תקין", REJECTED: "נחסם בסריקה" };
export const SCAN_NOTE_LABEL: Record<string, string> = {
  EICAR: "זוהה קובץ בדיקת נוזקה", PDF_ACTIVE_CONTENT: "PDF עם תוכן פעיל (סקריפט, הפעלה או קובץ מוטמע)",
  PDF_DAMAGED: "PDF פגום", IMAGE_DAMAGED: "תמונה פגומה",
};
export const ACTUAL_GAP_LABEL: Record<string, string> = {
  NO_LINES: "אין שורות הזמנה", NOT_BILLED: "טרם חויב", PARTIAL_BILLING: "חיוב חלקי, אינו רווח מאומת",
  NO_APPROVED_COST: "אין עלות מאושרת", COST_FOR_OLD_VERSION: "העלות המאושרת שייכת לגרסה קודמת של ההזמנה",
};
