import { collections } from "../portal/db";

interface WritesState { _id: "state"; writesEnabled?: boolean }

async function state() {
  const { db } = await collections();
  return db.collection<WritesState>("portalSmartsheet");
}
/**
 * Whether portal edits may be written to the sheet. The switch on the Smartsheet sync page decides;
 * until someone uses it, SMARTSHEET_WRITES_ENABLED does. Reads and portal updates work either way.
 */
export async function sheetWritesEnabled() {
  const saved = await (await state()).findOne({ _id: "state" }, { projection: { writesEnabled: 1 } });
  return saved?.writesEnabled ?? process.env.SMARTSHEET_WRITES_ENABLED === "true";
}
export async function setSheetWrites(enabled: boolean) {
  await (await state()).updateOne({ _id: "state" }, { $set: { writesEnabled: enabled } }, { upsert: true });
}
