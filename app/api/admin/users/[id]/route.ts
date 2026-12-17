import { ObjectId } from "mongodb";
import { getUsersCollection } from "@/lib/db";
import { failure, json, requireActor, checkOrigin } from "@/lib/portal/server";
import { adminEmails, emailKey, PortalError, staffRole } from "@/lib/portal/policy";
import { collections, transaction } from "@/lib/portal/db";
import { rateLimit } from "@/lib/portal/rate-limit";

export const dynamic = "force-dynamic";

/**
 * Deletes a staff account. Sign-in stops immediately: every admin and portal request
 * re-reads the account, and it no longer exists. History keeps the person's email on each
 * entry, and a password-free record of the account is kept in deletedUsers.
 */
export async function DELETE(request: Request, { params: routeParams }: { params: Promise<{ id: string }> }) {
  const params = await routeParams;
  try {
    checkOrigin(request);
    const actor = await requireActor(true);
    if (actor.role !== "admin") throw new PortalError("Administrator required", 403);
    if (!ObjectId.isValid(params.id)) throw new PortalError("Staff account not found", 404);
    if (actor.id === params.id) throw new PortalError("You can't delete your own account");
    await rateLimit(`staff-delete:${actor.id}`, 20);
    const users = await getUsersCollection();
    const user = await users.findOne({ _id: new ObjectId(params.id) });
    if (!user || !staffRole(user as { email: string; role?: string }))
      throw new PortalError("Staff account not found", 404);
    if (adminEmails.includes(emailKey(user.email)))
      throw new PortalError("Ryan and Glenn's administrator accounts are protected");
    const { db, memberships } = await collections();
    await transaction(async (session) => {
      const { password: _password, ...record } = user;
      await db.collection("deletedUsers").insertOne(
        { ...record, _id: new ObjectId(), userId: user._id.toString(), deletedAt: new Date(), deletedBy: actor.email },
        { session },
      );
      const removed = await users.deleteOne({ _id: user._id }, { session });
      if (removed.deletedCount !== 1) throw new PortalError("Staff account not found", 404);
      // Unused invitation and password links for this email stop working.
      await db.collection("accountTokens").updateMany(
        { email: emailKey(user.email), usedAt: { $exists: false } },
        { $set: { revoked: true } },
        { session },
      );
      await memberships.updateMany(
        { userId: user._id.toString() },
        { $set: { active: false } },
        { session },
      );
    });
    return json({ success: true });
  } catch (error) {
    return failure(error);
  }
}
