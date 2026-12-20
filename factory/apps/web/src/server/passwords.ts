// A-02: local leaked/common password list (no external calls). Extend the list as needed.
const COMMON = new Set([
  "123456789012", "password1234", "qwertyuiop12", "111111111111", "000000000000",
  "passwordpassword", "1234567890ab", "iloveyou1234", "adminadmin12", "welcome12345",
  "yuvalgvanim1", "yuvalcontrol", "letmein12345", "abc123456789", "password123!",
]);
export function isLeakedPassword(pw: string): boolean {
  const p = pw.toLowerCase();
  return COMMON.has(p) || /^(.)\1+$/.test(p) || /^(0123456789|1234567890)+/.test(p);
}
