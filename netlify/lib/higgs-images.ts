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
async function submitPrimary(prompt:string, model:string, ratio:string, reference?:string):Promise<string> {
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
async function primaryStatus(id:string):Promise<{status:string,results:{url:string}[],error:string|null}> {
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
import {randomUUID} from 'node:crypto';
import {stateStore} from './core';
import {submitBackup,backupStatus,type ImageRequest} from './vidlab-images';
import {ASPECT_RATIOS} from '../../src/options';

type Route = {input:ImageRequest; task:string; provider:'primary'|'backup'};
const routeKey=(id:string)=>'image-routing/'+id;

export async function startImage(prompt:string,model:string,ratio:string,reference?:string) {
  if(!Object.hasOwn(models,model)||!ASPECT_RATIOS.some(r=>r.value===ratio))throw Error('model: unsupported model or ratio');
  const id='img_'+randomUUID(),input={prompt,model,ratio,reference};
  let route:Route;
  try {route={input,task:await submitPrimary(prompt,model,ratio,reference),provider:'primary'};}
  catch {route={input,task:await submitBackup(input,id),provider:'backup'};}
  await stateStore().setJSON(routeKey(id),route);
  return id;
}
export async function imageStatus(id:string):ReturnType<typeof primaryStatus> {
  if(!id.startsWith('img_'))return primaryStatus(id); // Earlier jobs have only a provider ID.
  const db=stateStore(),key=routeKey(id);
  const row=await db.getWithMetadata(key,{type:'json'});
  if(!row)throw Error('Image task not found');
  const route=row.data as Route;
  if(route.provider==='backup')return backupStatus(route.task,route.input.ratio,id);
  let result;
  try {result=await primaryStatus(route.task);}
  catch(error) {
    // A transient status lookup failure is not a rejection of the generation.
    if(!(error instanceof Error) || !/Higgsfield (rejected job_status|job_status failed)/.test(error.message))
      return {status:'running',results:[],error:null};
  }
  if(result && result.status!=='failed')return result;
  // Parallel polls use the same VidLab idempotency key and the same request body.
  const task=await submitBackup(route.input,id);
  await db.setJSON(key,{...route,provider:'backup',task},{onlyIfMatch:row.etag});
  return {status:'running',results:[],error:null};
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
