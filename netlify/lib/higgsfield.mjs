import { getStore } from "@netlify/blobs";
import { randomBytes, createHash } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";


const host = "https://mcp.higgsfield.ai";
const endpoint = host + "/mcp";
const site = () => new URL(process.env.URL).origin;
const callback = () => site() + "/.netlify/functions/higgsfield-admin";
export function metadata() {
  return {
    client_id: site() + "/higgsfield-client.json",
    client_name: "Ad Localizer",
    redirect_uris: [callback()],
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
  };
}
const store = () => getStore({name:"higgsfield-oauth", consistency:"strong"});
export async function authorize() {
  const verifier = randomBytes(48).toString("base64url"),
    state = randomBytes(32).toString("hex");
  await store().setJSON(state,{verifier,expires:Date.now()+600000},{onlyIfNew:true});
  const url = new URL(host + "/oauth2/authorize");
  url.search = new URLSearchParams({
    client_id: metadata().client_id,
    redirect_uri: callback(),
    state,
    response_type: "code",
    scope: "openid email offline_access",
    resource: endpoint,
    code_challenge_method: "S256",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
  }).toString();
  return url.href;
}
async function exchange(params) {
  const r = await fetch(host + "/oauth2/token", {
    method: "POST",
    body: new URLSearchParams({
      client_id: metadata().client_id,
      resource: endpoint,
      ...params,
    }),
    signal: AbortSignal.timeout(20000),
  });
  if (!r.ok)
    throw Error(
      "Higgsfield token exchange failed (" +
        r.status +
        "). Reconnect in provider settings.",
    );
  const data = await r.json();
  if (!data.access_token) throw Error("Missing Higgsfield access token");
  return {
    access: data.access_token,
    refresh: data.refresh_token || null,
    expires: Date.now() + 1000 * (data.expires_in || 3600),
  };
}
export async function complete(code, state) {
  if (!/^[a-f0-9]{64}$/.test(state || "")) throw Error("Invalid OAuth state");

    const db=store(),v=await db.getWithMetadata(state,{type:"json"});
    if(!v?.data.verifier||v.data.expires<Date.now()||!(await db.setJSON(state,{used:true},{onlyIfMatch:v.etag})).modified)throw Error("OAuth session expired");
    await db.setJSON("account",await exchange({grant_type:"authorization_code",code,code_verifier:v.data.verifier,redirect_uri:callback()}));
    await db.delete(state);
}
async function access() {

    const db=store(),v=await db.getWithMetadata("account",{type:"json"}),d=v?.data;
    if(!d)throw Error("Connect Higgsfield in provider settings");
    if(d.expires>Date.now()+60000)return d.access;
    if(!d.refresh)throw Error("Reconnect Higgsfield");
    if(d.refreshUntil>Date.now()||!(await db.setJSON("account",{...d,refreshUntil:Date.now()+30000},{onlyIfMatch:v.etag})).modified)throw Error("Refreshing. Retry shortly.");
    const next=await exchange({grant_type:"refresh_token",refresh_token:d.refresh,client_id:d.clientId||metadata().client_id});
    await db.setJSON("account",{...next,clientId:d.clientId||metadata().client_id,refresh:next.refresh||d.refresh});
    return next.access;
  }
export async function session(fn) {
  const transport = new StreamableHTTPClientTransport(new URL(endpoint), {
    requestInit: { redirect:'error', headers: { Authorization: "Bearer " + (await access()) } },
  });
  const client = new Client({ name: "ad-localizer", version: "1.0" });
  try {
    await client.connect(transport);
    return await fn(client);
  } finally {
    await client.close();
  }
}
export async function catalog(client) {
  const tools = [];
  let cursor;
  do {
    const page = await client.listTools({ cursor });
    tools.push(...page.tools);
    cursor = page.nextCursor;
  } while (cursor);
  return tools;
}
