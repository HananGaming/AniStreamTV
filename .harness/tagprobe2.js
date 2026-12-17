async function q(vars, query){
  const r=await fetch('https://graphql.anilist.co',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({query,variables:vars})});
  return r.json();
}
const QUERY='query($t:[String],$adult:Boolean){Page(perPage:5){media(type:ANIME,tag_in:$t,sort:POPULARITY_DESC,isAdult:$adult){title{romaji} isAdult popularity}}}';
(async()=>{
 for (const t of ['Boys Love','Girls Love','Kids','Shounen','Seinen','Josei','Shoujo','Magic','Iyashikei','Ninja','Samurai','War','Military','Kodomomuke','Shonen']) {
   const a=await q({t:[t],adult:false},QUERY);
   const b=await q({t:[t],adult:true},QUERY);
   console.log(t.padEnd(14),'safe:',(a.data?.Page.media||[]).length,'adult:',(b.data?.Page.media||[]).length, (a.errors||b.errors)?JSON.stringify((a.errors||b.errors)[0].message):'');
   await new Promise(r=>setTimeout(r,400));
 }
})();
