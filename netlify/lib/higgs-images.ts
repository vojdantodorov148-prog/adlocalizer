// @ts-expect-error The OAuth module is shared with Netlify's JavaScript callback.
import { session } from './higgsfield.mjs';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';

const models = {gemini:'nano_banana_pro',chatgpt:'gpt_image_2',grok:'grok_image_2_0'} as const;
async function invoke(client:Client,name:string,args:Record<string,unknown>) {
  const response=await client.callTool({name,arguments:args});
  const text=Array.isArray(response.content)?response.content.find(c=>c.type==='text')?.text:undefined;
  if(response.isError) throw Error('Higgsfield rejected '+name);
  const data=response.structuredContent ?? JSON.parse(String(text));
  if(data.error) throw Error('Higgsfield '+name+' failed');
  return data;
}
export async function startImage(prompt:string, model:string, ratio:string, reference?:string):Promise<string> {
  if(!Object.hasOwn(models,model)) throw Error('model: unknown image model');
  return session(async(client:Client)=>{
    const params:Record<string,unknown>={model:models[model as keyof typeof models],prompt,aspect_ratio:ratio,count:1};
    if(model==='gemini')params.resolution='2k';
    if(reference){
      const imported=await invoke(client,'media_import_url',{url:reference,type:'image'});
      if(!imported.media_id) throw Error('Higgsfield reference import failed');
      params.medias=[{value:imported.media_id,role:'image_references'}];
    }
    const reply=await invoke(client,'generate_image',{params});
    const id=reply.results?.[0]?.id;
    if(typeof id!=='string')throw Error('Missing Higgsfield job ID');
    return id;
  });
}
export async function imageStatus(id:string):Promise<{status:string,results:{url:string}[],error:string|null}> {
  return session(async(client:Client)=>{
    const {generation}=await invoke(client,'job_status',{jobId:id});
    if(!generation)throw Error('Missing Higgsfield job status');
    const status=generation.status;
    if(status==='completed'){
      const raw=generation.results?.rawUrl;
      const urls=(Array.isArray(raw)?raw:[raw]).filter(u=>typeof u==='string' && u.startsWith('https://'));
      if(!urls.length)throw Error('Missing Higgsfield result URL');
      return {status:'done',results:urls.map(url=>({url})),error:null};
    }
    if(['failed','cancelled','canceled'].includes(status))return {status:'failed',results:[],error:'Higgsfield generation '+status};
    return {status:'running',results:[],error:null};
  });
}
export async function waitImage(id:string) {
  for(let n=0;n<80;n++){
    await new Promise(r=>setTimeout(r,3000));
    const data=await imageStatus(id);
    if(data.error)throw Error(data.error);
    if(data.status==='done')return data.results[0].url;
  }
  throw Error('Higgsfield image timed out');
}
