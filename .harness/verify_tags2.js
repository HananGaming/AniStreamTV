const tags = ['Ninja','Samurai','Reincarnation','Time Manipulation','Shounen','Shoujo','Seinen','Josei','Kids','Gore','Demons','Vampire','Space','Martial Arts','School','Survival','Detective','Super Power','Magic'];
async function probe(name){
  const q='query($t:[String]){Page(perPage:3){media(type:ANIME,tag_in:$t,sort:POPULARITY_DESC,isAdult:false){id}}}';
  const r=await fetch('https://graphql.anilist.co',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({query:q,variables:{t:[name]}})});
  const j=await r.json();
  if (j.errors) return 'ERR '+j.errors[0].message.slice(0,40);
  return (j.data?.Page.media||[]).length? 'ok':'EMPTY';
}
(async()=>{ const bad=[];
 for(const t of tags){ for(let i=0;i<3;i++){ const s=await probe(t); if(!/Too Many/.test(s)){ if(s!=='ok') bad.push('tag:'+t+' '+s); break; } await new Promise(r=>setTimeout(r,6000)); } await new Promise(r=>setTimeout(r,1200)); }
 console.log(bad.length? bad.join('\n') : 'all remaining tags return results');
})();
