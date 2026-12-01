import type { FinalSegment,GlossaryStore,TranslationMemoryEntry } from './localization';
async function request<T>(path:string,key:string,body?:object):Promise<T>{
  const res=await fetch('/api/v1/'+path,{method:body?'POST':'GET',headers:{authorization:'Bearer '+key,'content-type':'application/json'},body:body && JSON.stringify(body)});
  const data=await res.json().catch(()=>({}));
  if(!res.ok)throw Error(data.error || 'Ad Localizer HTTP '+res.status);
  return data;
}
export async function uploadImage(data:string,key:string){
  return (await request<{url:string}>('upload',key,{data})).url;
}
export function translateAd(url:string,market:string,instructions:string,key:string,memory:TranslationMemoryEntry[],glossary:GlossaryStore){
  return request<{segments:FinalSegment[],summary:string}>('translate',key,{url,market,instructions,memory,glossary});
}
export async function createTask(url:string,ratio:string,prompt:string,key:string,model:string){
  return (await request<{job_id:string}>('render',key,{url,ratio,prompt,model})).job_id;
}
export function verifyRenderedText(id:string,market:string,segments:FinalSegment[],key:string){
  return request<{matches:boolean,issues:string[]}>('verify',key,{id,market,segments});
}
export async function pollTask(id:string,key:string){
  for(let n=0;n<80;n++){
    await new Promise(r=>setTimeout(r,3000));
    const job=await request<{status:string,results:{url:string}[],error:string}>('jobs/'+id,key);
    if(job.status==='failed')throw Error(job.error);
    if(job.status==='done')return job.results[0].url;
  }
  throw Error('Higgsfield image timed out');
}
export async function fetchResultBlob(url:string){
  const res=await fetch(url);if(!res.ok)throw Error('Image download failed');return res.blob();
}
