import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "crypto";
import { collections } from "../portal/db";
import { accountOrigin } from "../portal/origins";
import { PortalError } from "../portal/policy";

// Read only: this client signs in and runs queries. It has no call that creates or changes anything in QuickBooks.

const AUTHORIZE = "https://appcenter.intuit.com/connect/oauth2";
const TOKEN = "https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer";
const REVOKE = "https://developer.api.intuit.com/v2/oauth2/tokens/revoke";
const SCOPE = "com.intuit.quickbooks.accounting";
const MINOR_VERSION = "75";
const PAGE = 1000;
const TIMEOUT = 20_000;

const settings = () => ({ id: process.env.QUICKBOOKS_CLIENT_ID || "", secret: process.env.QUICKBOOKS_CLIENT_SECRET || "" });
export const quickbooksConfigured = () => Boolean(settings().id && settings().secret);
const apiBase = () => process.env.QUICKBOOKS_ENVIRONMENT === "sandbox"
  ? "https://sandbox-quickbooks.api.intuit.com" : "https://quickbooks.api.intuit.com";

export interface Connection {
  _id: "connection";
  realmId: string;
  /** Encrypted with the app's client secret, so a copy of the database alone cannot open QuickBooks. */
  refreshToken: string;
  accessToken: string;
  accessExpiresAt: Date;
  connectedAt: Date;
  connectedBy: string;
  /** Set when Intuit no longer accepts the saved sign-in. */
  expired?: boolean;
}
interface PendingSignIn { _id: string; userId: string; expiresAt: Date }

const connections = async () => (await collections()).db.collection<Connection>("portalQuickBooks");
const signIns = async () => (await collections()).db.collection<PendingSignIn>("portalQuickBooksSignIns");
export const readConnection = async () => (await connections()).findOne({ _id: "connection" });

const cipherKey = () => createHash("sha256").update(`sbd-quickbooks-tokens:${settings().secret}`).digest();
function seal(value: string) {
  const iv = randomBytes(12), cipher = createCipheriv("aes-256-gcm", cipherKey(), iv);
  const data = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((part) => part.toString("base64")).join(".");
}
function unseal(value: string) {
  try {
    const [iv, tag, data] = value.split(".").map((part) => Buffer.from(part, "base64"));
    const decipher = createDecipheriv("aes-256-gcm", cipherKey(), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
  } catch {
    // The client secret was replaced since the tokens were saved.
    throw new PortalError("QuickBooks needs to be connected again", 409);
  }
}

/** Must be entered, exactly as written, under Redirect URIs in the Intuit app. */
export function redirectUri() {
  const origin = accountOrigin("staff");
  if (!origin) throw new PortalError("The site address is not configured", 503);
  return new URL("/api/portal/quickbooks/callback", origin).href;
}
const basicAuth = () => `Basic ${Buffer.from(`${settings().id}:${settings().secret}`).toString("base64")}`;

interface Tokens { access_token: string; refresh_token: string; expires_in: number }
async function requestTokens(fields: Record<string, string>): Promise<Tokens | "rejected"> {
  const response = await fetch(TOKEN, {
    method: "POST", cache: "no-store", signal: AbortSignal.timeout(TIMEOUT),
    headers: { Authorization: basicAuth(), Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields).toString(),
  });
  const data = await response.json().catch(() => ({}));
  if (data.error === "invalid_grant") return "rejected";
  if (!response.ok || !data.access_token || !data.refresh_token)
    throw new PortalError(`QuickBooks sign-in failed (${data.error || response.status})`, 502);
  return data;
}
const tokenFields = (tokens: Tokens) => ({
  refreshToken: seal(tokens.refresh_token), accessToken: seal(tokens.access_token),
  // Renewed a few minutes early, so a token never runs out halfway through a check.
  accessExpiresAt: new Date(Date.now() + (tokens.expires_in - 300) * 1000),
});

/** The Intuit page where a QuickBooks administrator approves the connection. */
export async function beginSignIn(userId: string) {
  if (!quickbooksConfigured()) throw new PortalError("QuickBooks keys have not been added to the site yet", 503);
  const state = randomUUID(), pending = await signIns();
  await pending.deleteMany({ expiresAt: { $lt: new Date() } });
  await pending.insertOne({ _id: state, userId, expiresAt: new Date(Date.now() + 15 * 60_000) });
  const query = new URLSearchParams({ client_id: settings().id, response_type: "code", scope: SCOPE, redirect_uri: redirectUri(), state });
  return `${AUTHORIZE}?${query}`;
}
/** Accepts Intuit's answer only for a sign-in this same person started here in the last 15 minutes. */
export async function finishSignIn(actor: { id: string; email: string }, query: URLSearchParams) {
  const started = await (await signIns()).findOneAndDelete({ _id: String(query.get("state") || ""), userId: actor.id, expiresAt: { $gt: new Date() } });
  if (!started) throw new PortalError("This QuickBooks sign-in has expired. Please start again.", 400);
  const code = query.get("code"), realmId = query.get("realmId") || "";
  if (!code || !/^\d+$/.test(realmId)) throw new PortalError("QuickBooks was not connected because the request was declined.", 400);
  const tokens = await requestTokens({ grant_type: "authorization_code", code, redirect_uri: redirectUri() });
  if (tokens === "rejected") throw new PortalError("QuickBooks did not accept this sign-in. Please start again.", 400);
  await (await connections()).replaceOne({ _id: "connection" }, {
    realmId, ...tokenFields(tokens), connectedAt: new Date(), connectedBy: actor.email,
  }, { upsert: true });
}
export async function disconnect() {
  const connection = await readConnection();
  if (!connection) return;
  // Removed here even if Intuit can't be reached; an administrator can also remove the app inside QuickBooks.
  try {
    await fetch(REVOKE, {
      method: "POST", signal: AbortSignal.timeout(TIMEOUT),
      headers: { Authorization: basicAuth(), Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({ token: unseal(connection.refreshToken) }),
    });
  } catch (error) { console.error("QuickBooks revoke failed", error instanceof Error ? error.message : error); }
  await (await connections()).deleteOne({ _id: "connection" });
}

async function accessToken(connection: Connection, renew = false) {
  if (!renew && connection.accessExpiresAt > new Date()) return unseal(connection.accessToken);
  const tokens = await requestTokens({ grant_type: "refresh_token", refresh_token: unseal(connection.refreshToken) });
  if (tokens === "rejected") {
    await (await connections()).updateOne({ _id: "connection", refreshToken: connection.refreshToken }, { $set: { expired: true } });
    throw new PortalError("QuickBooks needs to be connected again", 409);
  }
  const fields = tokenFields(tokens);
  // Intuit replaces the refresh token from time to time, so the newest one is always the one kept.
  await (await connections()).updateOne({ _id: "connection", realmId: connection.realmId }, { $set: fields, $unset: { expired: "" } });
  Object.assign(connection, fields);
  return tokens.access_token;
}

async function runQuery(connection: Connection, query: string) {
  const url = `${apiBase()}/v3/company/${connection.realmId}/query?${new URLSearchParams({ query, minorversion: MINOR_VERSION })}`;
  const send = async (renew: boolean) => fetch(url, {
    cache: "no-store", signal: AbortSignal.timeout(TIMEOUT),
    headers: { Authorization: `Bearer ${await accessToken(connection, renew)}`, Accept: "application/json" },
  });
  let response = await send(false);
  if (response.status === 401) response = await send(true);
  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.QueryResponse) {
    const reason = data?.Fault?.Error?.[0]?.Message || `request failed (${response.status})`;
    // Intuit support asks for this id when looking into a failed call.
    console.error("QuickBooks query failed", response.status, response.headers.get("intuit_tid"), reason);
    throw new PortalError(`QuickBooks: ${reason}`, 502);
  }
  return data.QueryResponse as Record<string, unknown>;
}
async function readAll<T>(connection: Connection, entity: string, where: string) {
  const all: T[] = [];
  for (;;) {
    const page = (await runQuery(connection, `select * from ${entity} where ${where} orderby Id startposition ${all.length + 1} maxresults ${PAGE}`))[entity] as T[] | undefined;
    all.push(...(page || []));
    if (!page || page.length < PAGE) return all;
  }
}

interface Ref { value: string; name?: string }
export interface QboInvoice {
  Id: string; DocNumber?: string; TxnDate?: string; DueDate?: string; TotalAmt?: number; Balance?: number;
  EmailStatus?: string; DeliveryInfo?: { DeliveryTime?: string };
  CustomerRef?: Ref; ProjectRef?: Ref; PrivateNote?: string; CustomerMemo?: { value?: string };
  ShipAddr?: Record<string, unknown>; BillAddr?: Record<string, unknown>;
  CustomField?: { Name?: string; StringValue?: string }[];
  /** Taken on the invoice itself, not as a separate payment. */
  Deposit?: number;
  LinkedTxn?: { TxnId?: string; TxnType?: string }[];
  Line?: { DetailType?: string; Amount?: number; Description?: string; SalesItemLineDetail?: { ItemRef?: Ref } }[];
}
export interface QboCustomer { Id: string; DisplayName?: string; FullyQualifiedName?: string; CompanyName?: string; ParentRef?: Ref }
export const readInvoices = (connection: Connection, since: string) => readAll<QboInvoice>(connection, "Invoice", `TxnDate >= '${since}'`);
export const readCustomers = (connection: Connection) => readAll<QboCustomer>(connection, "Customer", "Active in (true, false)");
