import Link from "next/link";

/** Hebrew 404 for unknown routes and for records the user may not see (the two are deliberately identical). */
export default function NotFound() {
  return (
    <main id="main" className="mx-auto max-w-xl space-y-3 p-6">
      <h1 className="text-2xl font-bold">הדף לא נמצא</h1>
      <p>הכתובת אינה קיימת, או שאין לכם הרשאה לצפות בה.</p>
      <Link href="/" className="underline">חזרה למסך הראשי</Link>
    </main>
  );
}
