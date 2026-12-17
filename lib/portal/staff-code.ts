import { createHmac, randomInt } from "crypto";
import { getDb } from "../db";
import { sendTransactionalEmail } from "../brevo";
import { rateLimit } from "./rate-limit";

type Challenge = { _id: string; digest: string; expiresAt: Date };
export async function verifyStaffCode(id: string, email: string, version: number, input?: string) {
  const secret = process.env.NEXTAUTH_SECRET;
  if (!secret) throw new Error("Verification unavailable");
  const codes = (await getDb()).collection<Challenge>("staffSignInCodes");
  const digest = (code: string) => createHmac("sha256", secret)
    .update(JSON.stringify([id, email, version, code])).digest("hex");
  if (!input) {
    await rateLimit("staff-code:" + id, 4);
    const code = randomInt(100000, 1000000).toString();
    await codes.updateOne({ _id: id }, { $set: { digest: digest(code), expiresAt: new Date(Date.now() + 600000) } }, { upsert: true });
    const message = "Your Senior By Design sign-in code is " + code + ". It expires in 10 minutes. Do not share this code.";
    try { await sendTransactionalEmail([{ email }], "Senior By Design sign-in code", "<p>" + message + "</p>", message); }
    catch { throw new Error("StaffCodeDeliveryFailed"); }
    throw new Error("StaffCodeRequired");
  }
  await rateLimit("staff-verify:" + id, 6);
  if (!/^\d{6}$/.test(input)) return false;
  const used = await codes.deleteOne({ _id: id, digest: digest(input), expiresAt: { $gt: new Date() } });
  return used.deletedCount === 1;
}
