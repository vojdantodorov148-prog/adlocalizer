import { authorize, complete, session, catalog } from '../lib/higgsfield.mjs';
import { isAuthorized, env } from '../lib/core';
export default async function(request) {
  const q = new URL(request.url).searchParams;
  const headers = {'Cache-Control':'no-store','Referrer-Policy':'no-referrer'};
  try {
    if (request.method==='GET' && q.has('code')) {
      await complete(q.get('code'),q.get('state'));
      return new Response('Higgsfield is connected to Ad Localizer. You can close this tab.',{headers});
    }
    if (request.method!=='POST' || !isAuthorized(request.headers.get('authorization'),env('ADLOCALIZER_MCP_TOKEN'))) return new Response('Owner authorization required',{status:401,headers});
    const {action}=await request.json();
    if(action==='connect') return Response.json({url:await authorize()},{headers});
    if(action==='status') return Response.json({tools:await session(async client=>(await catalog(client)).map(t=>t.name))},{headers});
    return new Response('Unknown action',{status:400,headers});
  } catch { return new Response('Higgsfield connection failed. Start authorization again.',{status:400,headers}); }
}
