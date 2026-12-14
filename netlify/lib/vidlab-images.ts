import { PNG } from 'pngjs';
import jpeg from 'jpeg-js';
import {assetStore,env,saveAsset,signedUrl} from './core';

export type ImageRequest = {prompt:string; model:string; ratio:string; reference?:string};
const models:Record<string,string>={gemini:'nano-banana-pro',chatgpt:'gpt-image-2',grok:'grok-imagine-image-2.0'};
const endpoint='https://vidlab.ai/v1/generations';
async function request(path:string, options:RequestInit={}) {
  const res=await fetch(endpoint+path,{...options,redirect:'error',signal:AbortSignal.timeout(20000),
    headers:{...options.headers,Authorization:'Bearer '+env('VIDLAB_API_KEY')}});
  if(!res.ok) throw Error('Image service HTTP '+res.status);
  return (await res.json()).data;
}
export async function submitBackup(input:ImageRequest,id:string) {
  const job=await request('',{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':id},
    body:JSON.stringify({model:models[input.model],input:{prompt:input.prompt,n:1,
      aspect_ratio:input.ratio==='4:5'?'3:4':input.ratio,resolution:input.model==='gemini'?'2k':'1k',
      ...(input.reference?{images:[input.reference]}:{})}})});
  if(!job?.id)throw Error('Image service did not accept the task');
  return String(job.id);
}
// VidLab accepts 3:4 as its closest portrait format. Pad the sides with edge
// pixels so all of the copy survives and the download has the requested ratio.
async function portrait(url:string,id:string) {
  const path='fallback/'+id+'.png';
  if(!await assetStore().getMetadata(path)){
    const r=await fetch(url,{signal:AbortSignal.timeout(30000)});if(!r.ok)throw Error('Image download failed');
    const bytes=Buffer.from(await r.arrayBuffer());
    const src=bytes[0]===255?jpeg.decode(bytes):PNG.sync.read(bytes);
    const unit=Math.ceil(Math.max(src.width/4,src.height/5));
    const dst=new PNG({width:4*unit,height:5*unit});
    const left=Math.floor((dst.width-src.width)/2),top=Math.floor((dst.height-src.height)/2);
    for(let y=0;y<dst.height;y++){
      const sy=Math.min(src.height-1,Math.max(0,y-top));
      const row=src.data.subarray(sy*src.width*4,(sy+1)*src.width*4);
      const target=dst.data.subarray(y*dst.width*4,(y+1)*dst.width*4);
      target.fill(row.subarray(0,4),0,left*4);
      target.set(row,left*4);
      target.fill(row.subarray(-4),(left+src.width)*4);
    }
    await saveAsset(path,PNG.sync.write(dst),'image/png');
  }
  return signedUrl(path);
}
export async function backupStatus(task:string,ratio:string,id:string) {
  const job=await request('/'+encodeURIComponent(task));
  if(['failed','canceled','cancelled'].includes(job.status))return {status:'failed',results:[],error:'Сликата не можеше да се генерира.'};
  if(job.status!=='succeeded')return {status:'running',results:[],error:null};
  let url=job.outputs?.[0]?.url;
  if(typeof url!=='string'||!url.startsWith('https://'))throw Error('Missing result URL');
  if(ratio==='4:5')url=await portrait(url,id);
  return {status:'done',results:[{url}],error:null};
}
