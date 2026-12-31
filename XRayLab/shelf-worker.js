import {pipeline,env,RawImage} from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.2/dist/transformers.min.js'
env.allowLocalModels=false
env.backends.onnx.wasm.numThreads=1
const labels=['a small box with a lid','a cardboard package','a small storage box','a book','a bottle','a shelf','a stack of papers']
self.onmessage=async({data:{pixels,width,height}})=>{
 try{
  const detect=await pipeline('zero-shot-object-detection','Xenova/owlvit-base-patch32',{
   revision:'b75f4e52949639c3bb0b96546ea4149482f6e7ef',dtype:'q8',device:'wasm',
   progress_callback:p=>{
    if(p.status==='progress'&&p.file?.endsWith('.onnx'))postMessage({note:'Загрузка модели · '+Math.floor(p.progress)+'%'})
   }
  })
  postMessage({note:'Ищу коробки на снимке…'})
  const result=await detect(new RawImage(pixels,width,height,4).rgb(),labels,{threshold:.04,top_k:100})
  postMessage({result:result.map(a=>({...a,target:labels.slice(0,3).includes(a.label)}))})
 }catch(e){postMessage({error:String(e.message).slice(0,140)})}
}
