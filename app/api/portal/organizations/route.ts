import { ObjectId } from "mongodb";
import { getUsersCollection } from "@/lib/db";
import { collections, transaction } from "@/lib/portal/db";
import { body, failure, json, requirePortalActor } from "@/lib/portal/server";
import {
  canManageOrganization,
  issueToken,
  validEmail,
} from "@/lib/portal/accounts";
import {
  isStaff,
  PortalError,
  makeSlug,
  slug,
  text,
  enumValue,
} from "@/lib/portal/policy";
import { rateLimit } from "@/lib/portal/rate-limit";
import { pushProjectSafely } from "@/lib/smartsheet/sync";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
export async function GET() {
  try {
    const actor = await requirePortalActor(),
      c = await collections();
    const organizations = await c.organizations
      .find(
        isStaff(actor)
          ? {}
          : {
              _id: { $in: actor.memberships.map((m) => m.organizationId) },
              active: true,
            },
      )
      .sort({ name: 1 })
      .toArray();
    const manageable = organizations.filter(
      (o) =>
        isStaff(actor) ||
        actor.memberships.some(
          (m) =>
            m.organizationId === o._id && m.role === "admin" && !m.projectIds,
        ),
    );
    const members = await c.memberships
      .find({ organizationId: { $in: manageable.map((o) => o._id) } })
      .toArray();
    const invitations = await c.db
      .collection("accountTokens")
      .find({
        kind: "invite",
        organizationId: { $in: manageable.map((o) => o._id) },
        usedAt: { $exists: false },
        revoked: { $ne: true },
      })
      .project({
        _id: 0,
        email: 1,
        organizationId: 1,
        role: 1,
        projectIds: 1,
        delivery: 1,
        expiresAt: 1,
      })
      .toArray();
    const users = await (
      await getUsersCollection()
    )
      .find({
        _id: {
          $in: members
            .map((m) => m.userId)
            .filter(ObjectId.isValid)
            .map((id) => new ObjectId(id)),
        },
      })
      .project({ fullName: 1, position: 1, phone: 1 })
      .toArray();
    const people = new Map(users.map((u) => [u._id.toString(), u]));
    return json({
      organizations,
      members: members.map((m) => {
        const p = people.get(m.userId);
        return {
          ...m,
          fullName: p?.fullName || "",
          position: p?.position || "",
          phone: p?.phone || "",
        };
      }),
      invitations,
      actor,
    });
  } catch (error) {
    return failure(error);
  }
}
export async function POST(request: Request) {
  try {
    const actor = await requirePortalActor(),
      data = await body(request, 20000),
      c = await collections();
    if (data.action === "create") {
      if (!isStaff(actor)) throw new PortalError("SBD staff required", 403);
      const type = enumValue(
          data.type,
          ["company", "operator"] as const,
          "Organization type",
        ),
        name = text(data.name, "Organization name"),
        key = slug(data.slug ?? makeSlug(name).slice(0, 100).replace(/-$/, ""), "Organization ID");
      const org = {
        _id: `${type}:${key}`,
        type,
        slug: key,
        name,
        active: true,
        version: 1,
        createdAt: new Date(),
      };
      if (await c.organizations.findOne({ _id: org._id }))
        throw new PortalError("An organization with this name or ID already exists", 409);
      await c.organizations.insertOne(org);
      return json({ success: true });
    }
    if (data.action === "invite-project") {
      if (!isStaff(actor)) throw new PortalError("SBD staff required", 403);
      const project = await c.projects.findOne({
        _id: text(data.projectId, "Project"),
        archived: false,
      });
      if (!project) throw new PortalError("Project not found", 404);
      await canManageOrganization(actor, project.companyId);
      if (
        !Array.isArray(data.emails) ||
        !data.emails.length ||
        data.emails.length > 20
      )
        throw new PortalError("Enter between 1 and 20 email addresses");
      const emails = [...new Set(data.emails.map(validEmail))];
      const results = [];
      for (const email of emails) {
        try {
          await rateLimit(`invite:${actor.id}`, 30);
          // Retain other pending project invitations when issuing a new single-use link.
          const pending = await c.db
            .collection("accountTokens")
            .find({
              email,
              organizationId: project.companyId,
              kind: "invite",
              usedAt: { $exists: false },
              revoked: { $ne: true },
              expiresAt: { $gt: new Date() },
            })
            .toArray();
          if (pending.some((token) => !Array.isArray(token.projectIds)))
            throw new PortalError(
              "An account-wide invitation is already pending. Revoke it in Organizations before sending a project-only invitation.",
            );
          const projectIds = [
            ...new Set([
              project._id,
              ...pending.flatMap((token) => token.projectIds as string[]),
            ]),
          ];
          await issueToken(
            email,
            {
              kind: "invite",
              organizationId: project.companyId,
              role: "member",
              projectIds,
              createdBy: actor.id,
            },
            actor.email,
          );
          results.push({ email, sent: true });
        } catch (error) {
          results.push({
            email,
            sent: false,
            error:
              error instanceof PortalError
                ? error.message
                : "Unable to send invitation. Try again.",
          });
        }
      }
      return json({ results });
    }
    const id = text(data.organizationId, "Organization");
    const org = await canManageOrganization(actor, id);
    const audit = c.db.collection("portalAudit");
    const base = {
      organizationId: id,
      actorId: actor.id,
      by: isStaff(actor) ? "SBD staff" : actor.email,
      at: new Date(),
    };
    if (data.action === "history") {
      const history = await audit
        .find({
          organizationId: id,
          action: {
            $in: [
              "membership",
              "invite",
              "revoke-invite",
              "accepted",
              "assigned",
              "unassigned",
            ],
          },
        })
        .sort({ at: -1 })
        .limit(50)
        .project({ _id: 0, action: 1, by: 1, email: 1, at: 1, description: 1 })
        .toArray();
      return json({ history });
    }
    // Unassign takes a project away from its operator. An organization can only hand a project to another one.
    if (data.action === "assign" || data.action === "unassign") {
      const removing = data.action === "unassign";
      if (!isStaff(actor)) throw new PortalError("SBD staff required", 403);
      const field = org.type === "company" ? "companyId" : "operatorId";
      if (removing && field === "companyId")
        throw new PortalError("Every project needs an organization. Move it to another one instead.");
      const next = removing ? "" : id;
      const projectId = text(data.projectId, "Project");
      await transaction(async (session) => {
        const p = await c.projects.findOne(
          { _id: projectId, archived: false },
          { session },
        );
        if (!p || p.version !== data.version || p[field] !== data.previousId)
          throw new PortalError("Project changed. Refresh and try again.", 409);
        const previous = p[field];
        if (previous === next) throw new PortalError("Project already assigned");
        if (removing && previous !== id) throw new PortalError("Project changed. Refresh and try again.", 409);
        await c.projects.updateOne(
          { _id: projectId },
          {
            $set: {
              [field]: next,
              operatorApproval: false,
              updatedAt: new Date(),
            },
            $inc: { version: 1 },
          },
          { session },
        );
        // A later transfer back must not restore a former selected-project grant.
        await c.memberships.updateMany(
          { organizationId: previous, projectIds: projectId },
          { $pull: { projectIds: projectId } },
          { session },
        );
        await c.db
          .collection<{
            kind: string;
            organizationId: string;
            projectIds?: string[];
            usedAt?: Date;
          }>("accountTokens")
          .updateMany(
            {
              kind: "invite",
              organizationId: previous,
              projectIds: projectId,
              usedAt: { $exists: false },
            },
            { $pull: { projectIds: projectId } },
            { session },
          );
        await audit.insertMany(
          [
            ...(next ? [{ ...base, action: "assigned", description: p.name }] : []),
            ...(previous ? [{ ...base, organizationId: previous, action: "unassigned", description: p.name }] : []),
          ],
          { session },
        );
      });
      // The sheet has a column for the organization but none for the operator.
      return json({ success: true, ...(field === "companyId" ? { ownerGroup: await pushProjectSafely(projectId) } : {}) });
    }
    async function access() {
      const role = enumValue(data.role, ["admin", "member"] as const, "Role");
      const scope = enumValue(
        data.scope,
        ["all", "selected"] as const,
        "Project access",
      );
      if (scope === "all") return { role, projectIds: undefined };
      if (role === "admin")
        throw new PortalError("Administrators need all projects");
      if (!Array.isArray(data.projectIds))
        throw new PortalError("Choose projects");
      const projectIds = [
        ...new Set(data.projectIds.map((v) => text(v, "Project"))),
      ];
      if (projectIds.length === 0 && data.action === "invite")
        throw new PortalError("Select at least one project");
      const count = await c.projects.countDocuments({
        _id: { $in: projectIds },
        archived: false,
        $or: [{ companyId: id }, { operatorId: id }],
      });
      if (count !== projectIds.length)
        throw new PortalError(
          "Choose active projects in this organization",
          403,
        );
      return { role, projectIds };
    }
    const describe = (role: string, ids?: string[]) =>
      role === "admin"
        ? "Administrator, all projects"
        : ids
          ? "Member, " + ids.length + " selected"
          : "Member, all projects";
    if (data.action === "rename") {
      if (!isStaff(actor)) throw new PortalError("SBD staff required", 403);
      await c.organizations.updateOne(
        { _id: id },
        {
          $set: { name: text(data.name, "Organization name") },
          $inc: { version: 1 },
        },
      );
      return json({ success: true });
    }
    if (data.action === "invite" || data.action === "revoke-invite") {
      const email = validEmail(data.email);
      await rateLimit(`invite:${actor.id}`, 30);
      if (data.action === "revoke-invite") {
        await c.db.collection("accountTokens").updateMany(
          {
            email,
            organizationId: id,
            kind: "invite",
            usedAt: { $exists: false },
          },
          { $set: { revoked: true } },
        );
        await audit.insertOne({ ...base, action: "revoke-invite", email });
        return json({ success: true });
      }
      const { role, projectIds } = await access();
      if (await c.memberships.findOne({ organizationId: id, email }))
        throw new PortalError(
          "Already on the team. Edit their access instead.",
          409,
        );
      if (
        data.replace !== true &&
        (await c.db.collection("accountTokens").findOne({
          email,
          organizationId: id,
          kind: "invite",
          usedAt: { $exists: false },
          revoked: { $ne: true },
          delivery: { $ne: "failed" },
        }))
      )
        throw new PortalError("Already invited. Use Edit and resend.", 409);
      await issueToken(
        email,
        {
          kind: "invite",
          organizationId: id,
          role,
          ...(projectIds ? { projectIds } : {}),
          createdBy: actor.id,
        },
        actor.email,
      );
      await audit.insertOne({
        ...base,
        action: "invite",
        email,
        projectIds,
        description: describe(role, projectIds),
      });
      return json({ success: true });
    }
    if (data.action === "membership") {
      const memberId = text(data.memberId, "Membership ID");
      const { role, projectIds } = await access();
      if (typeof data.active !== "boolean")
        throw new PortalError("Active status required");
      const active = data.active;
      await transaction(async (session) => {
        await c.organizations.updateOne(
          { _id: id },
          { $inc: { version: 1 } },
          { session },
        );
        const member = await c.memberships.findOne(
          { _id: memberId, organizationId: id },
          { session },
        );
        if (!member) throw new PortalError("Membership not found", 404);
        if (!isStaff(actor) && member.userId === actor.id)
          throw new PortalError(
            "Ask another administrator to change your access",
            403,
          );
        if (
          data.previous !==
          JSON.stringify([
            member.role,
            member.active,
            member.projectIds ?? null,
          ])
        )
          throw new PortalError("Access changed. Refresh and try again.", 409);
        if (
          member.role === "admin" &&
          member.active &&
          (!active || role !== "admin") &&
          (await c.memberships.countDocuments(
            {
              organizationId: id,
              role: "admin",
              active: true,
              projectIds: { $exists: false },
            },
            { session },
          )) <= 1
        )
          throw new PortalError(
            "Keep at least one active account administrator",
          );
        await c.memberships.updateOne(
          { _id: memberId },
          {
            $set: { role, active, ...(projectIds ? { projectIds } : {}) },
            ...(!projectIds ? { $unset: { projectIds: "" as const } } : {}),
          },
          { session },
        );
        await c.db.collection("accountTokens").updateMany(
          {
            email: member.email,
            organizationId: id,
            kind: "invite",
            usedAt: { $exists: false },
          },
          { $set: { revoked: true } },
          { session },
        );
        await c.db.collection("portalAudit").insertOne(
          {
            ...base,
            email: member.email,
            projectIds,
            previous: data.previous,
            description: active ? describe(role, projectIds) : "Disabled",
            action: "membership",
            memberId,
            role,
            active,
            at: new Date(),
          },
          { session },
        );
      });
      return json({ success: true });
    }
    throw new PortalError("Unknown organization action");
  } catch (error) {
    return failure(error);
  }
}
