const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"}});
export async function onRequestGet({params,env}){
 if(!env.REPLICATE_API_TOKEN)return json({error:"REPLICATE_API_TOKEN tanımlanmamış."},503);
 const id=String(params.id||"");
 if(!/^[a-zA-Z0-9_-]{6,100}$/.test(id))return json({error:"Geçersiz üretim kimliği."},400);
 const response=await fetch("https://api.replicate.com/v1/predictions/"+encodeURIComponent(id),{headers:{"Authorization":"Bearer "+env.REPLICATE_API_TOKEN}});
 const data=await response.json().catch(()=>({}));
 if(!response.ok)return json({error:data.detail||"Üretim durumu alınamadı."},response.status);
 return json({id:data.id,status:data.status,output:data.output||null,error:data.error||null});
}