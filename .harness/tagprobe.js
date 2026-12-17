const tags = ['Isekai','Iyashikei','Historical','Idol','Harem','Reverse Harem','Military','War','Cyberpunk','Post-Apocalyptic','Boys Love','Girls Love','Ninja','Samurai','Reincarnation','Time Travel','Shounen','Shoujo','Seinen','Josei','Kids','Gore','Demons','Vampire','Space','Martial Arts','School','Survival','Detective','Super Power','Magic','Female Protagonist','Coming of Age'];
async function probe(t){
  const q='query($t:[String]){Page(perPage:1){media(type:ANIME,tag_in:$t,isAdult:false){id}}}';
  const r=await fetch('https://graphql.anilist.co',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({query:q,variables:{t:[t]}})});
  const j=await r.json();
  return j.errors? 'BAD: '+j.errors[0].message.slice(0,60) : 'ok';
}
(async()=>{ for(const t of tags) console.log(t.padEnd(22), await probe(t)); })();
