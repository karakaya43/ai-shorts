const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"}});
export async function onRequestPost({request,env}){
 if(!env.REPLICATE_API_TOKEN)return json({error:"Sunucu ayarı eksik: REPLICATE_API_TOKEN tanımlanmamış."},503);
 let body;try{body=await request.json()}catch{return json({error:"Geçersiz istek."},400)}
 const prompt=typeof body.prompt==="string"?body.prompt.trim():"";
 if(!prompt||prompt.length>1200)return json({error:"Video açıklaması 1-1200 karakter olmalı."},400);
 const styles={realistic:"photorealistic",cinematic:"cinematic",anime:"anime style",cartoon:"cartoon animation",documentary:"documentary style"};
 const formats={"9:16":"vertical 9:16 composition","16:9":"widescreen 16:9 composition","1:1":"square 1:1 composition"};
 const fullPrompt=[prompt,styles[body.style]||"cinematic",formats[body.format]||formats["9:16"]].join(", ");
 const input={prompt:fullPrompt,prompt_optimizer:true};
 if(body.firstFrameImage!==undefined){
  if(typeof body.firstFrameImage!=="string"||body.firstFrameImage.length>900000||!/^data:image\\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(body.firstFrameImage)){
   return json({error:"Önceki sahnenin referans karesi geçersiz veya çok büyük."},400);
  }
  input.first_frame_image=body.firstFrameImage;
 }
 const response=await fetch("https://api.replicate.com/v1/models/minimax/video-01/predictions",{method:"POST",headers:{"Authorization":"Bearer "+env.REPLICATE_API_TOKEN,"Content-Type":"application/json","Prefer":"wait=1"},body:JSON.stringify({input})});
 const data=await response.json().catch(()=>({}));
 if(!response.ok)return json({error:data.detail||data.error||"AI sağlayıcısı isteği reddetti."},response.status);
 return json({id:data.id,status:data.status});
}