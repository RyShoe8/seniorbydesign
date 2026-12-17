import { rateLimit } from "./portal/rate-limit";

export function escapeText(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
export async function publicLimit(request: Request, action: string, count: number) {
  const ip = request.headers.get("x-vercel-forwarded-for")?.split(",")[0].trim() ||
    request.headers.get("x-real-ip") || request.headers.get("x-forwarded-for")?.split(",")[0].trim() || "unknown";
  await rateLimit("public:" + action + ":" + ip, count, 15);
}
export function validForm(data: Record<string, unknown>) {
  return !!data && typeof data.email === "string" && data.email.length <= 254 &&
    /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(data.email) &&
    Object.entries(data).every(([key, value]) => value == null || (key === "newsletter" && typeof value === "boolean") ||
      (typeof value === "string" && value.length <= (key === "message" || key === "recaptchaToken" ? 10000 : 500)));
}
