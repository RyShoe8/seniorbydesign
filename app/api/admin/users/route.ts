import { validAssignment } from "@/lib/staff-teams";
import { roster } from "@/lib/staff-roster";
import { ObjectId } from "mongodb";
import { getUsersCollection } from "@/lib/db";
import { body, failure, json, requireActor } from "@/lib/portal/server";
import { issueToken, validEmail } from "@/lib/portal/accounts";
import {
  adminEmails,
  emailKey,
  PortalError,
  staffRole,
} from "@/lib/portal/policy";
import { collections } from "@/lib/portal/db";
import { rateLimit } from "@/lib/portal/rate-limit";
export const dynamic = "force-dynamic";
export async function GET() {
  try {
    const actor = await requireActor(true);
    if (actor.role !== "admin")
      throw new PortalError("Administrator required", 403);
    const users = await (
      await getUsersCollection()
    )
      .find({ role: { $in: ["admin", "user", "team"] } })
      .project({ password: 0 })
      .toArray();
    const { db } = await collections();
    const invitations = await db
      .collection("accountTokens")
      .find({ kind: "invite", staff: true, usedAt: { $exists: false }, revoked: { $ne: true } })
      .project({ _id: 0, email: 1, delivery: 1, expiresAt: 1 })
      .toArray();
    return json({
      users: users.map((u) => ({
        ...u,
        role: staffRole(u as { email: string; role: string }),
      })),
      invitations,
      roster,
    });
  } catch (error) {
    return failure(error);
  }
}
export async function POST(request: Request) {
  try {
    const actor = await requireActor(true);
    if (actor.role !== "admin")
      throw new PortalError("Administrator required", 403);
    const data = await body(request, 10000);
    if (data.action === "reset") {
      // Emails the person a link to choose a new password; nobody else sees or sets it.
      if (typeof data.id !== "string" || !ObjectId.isValid(data.id))
        throw new PortalError("Staff account not found", 404);
      await rateLimit(`staff-reset:${actor.id}`, 20);
      const user = await (await getUsersCollection()).findOne({ _id: new ObjectId(data.id) });
      if (!user || !staffRole(user as { email: string; role: string }))
        throw new PortalError("Staff account not found", 404);
      if (user.disabled)
        throw new PortalError("Restore this account before sending a password reset");
      await issueToken(emailKey(user.email), { kind: "reset", createdBy: actor.id, staff: true }, actor.email);
      return json({ success: true, message: `Password reset link sent to ${user.email}.` });
    }
    const email = validEmail(data.email);
    await rateLimit(`staff-invite:${actor.id}`, 20);
    if (data.action === "revoke") {
      const { db } = await collections();
      await db
        .collection("accountTokens")
        .updateMany(
          { email, kind: "invite", staff: true, usedAt: { $exists: false } },
          { $set: { revoked: true } },
        );
    } else
      await issueToken(email, {
        kind: "invite",
        staff: true,
        createdBy: actor.id,
      }, actor.email);
    return json({ success: true });
  } catch (error) {
    return failure(error);
  }
}
export async function PUT(request: Request) {
  try {
    const actor = await requireActor(true);
    if (actor.role !== "admin")
      throw new PortalError("Administrator required", 403);
    const data = await body(request, 10000);
    if (data.assignment !== undefined) {
      const { id, assignment } = data;
      if (typeof id !== "string" || !ObjectId.isValid(id) ||
          Object.keys(data).some(key => key !== "id" && key !== "assignment") ||
          (assignment !== null && !validAssignment(assignment)))
        throw new PortalError("Invalid team assignment");
      // Team changes never grant access or invalidate a person's session.
      const users = await getUsersCollection();
      const updatedAt = new Date();
      const result = await users.updateOne(
        { _id: new ObjectId(id), role: { $in: ["admin", "team", "user"] } },
        assignment === null
          ? { $unset: { assignment: "" }, $set: { updatedAt } }
          : { $set: { assignment: { team: assignment.team, title: assignment.title.trim(), lead: assignment.lead.trim() }, updatedAt } },
      );
      if (!result.matchedCount) throw new PortalError("Staff account not found", 404);
      return json({ success: true });
    }
    if (
      typeof data.id !== "string" ||
      !ObjectId.isValid(data.id) ||
      (data.role !== undefined && data.role !== "admin" && data.role !== "team") ||
      (data.disabled !== undefined && typeof data.disabled !== "boolean") ||
      (data.portalAccess !== undefined && typeof data.portalAccess !== "boolean") ||
      (data.role === undefined && data.disabled === undefined && data.portalAccess === undefined)
    )
      throw new PortalError("Invalid account update");
    if (data.portalAccess !== undefined && (data.role !== undefined || data.disabled !== undefined))
      throw new PortalError("Update portal access separately");
    const users = await getUsersCollection(),
      user = await users.findOne({ _id: new ObjectId(data.id) });
    if (!user || !staffRole(user))
      throw new PortalError("Staff account not found", 404);
    if (data.portalAccess === undefined && adminEmails.includes(emailKey(user.email)))
      throw new PortalError(
        "Ryan and Glenn's administrator accounts are protected",
      );
    if (data.portalAccess === undefined && actor.id === data.id)
      throw new PortalError("Ask another administrator to change your own access");
    await users.updateOne(
      { _id: user._id },
      {
        $set: {
          ...(typeof data.disabled === "boolean" ? { disabled: data.disabled } : {}),
          ...(data.role ? { role: data.role, adminGranted: data.role === "admin" } : {}),
          ...(typeof data.portalAccess === "boolean" ? { portalAccess: data.portalAccess } : {}),
          updatedAt: new Date(),
        },
        $inc: { sessionVersion: 1 },
      },
    );
    return json({ success: true });
  } catch (error) {
    return failure(error);
  }
}
