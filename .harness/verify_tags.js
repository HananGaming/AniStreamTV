const tags = ['Isekai','Iyashikei','Historical','Idol','Female Harem','Male Harem','Military','War','Cyberpunk','Post-Apocalyptic',"Boys' Love",'Yuri','Ninja','Samurai','Reincarnation','Time Manipulation','Shounen','Shoujo','Seinen','Josei','Kids','Gore','Demons','Vampire','Space','Martial Arts','School','Survival','Detective','Super Power','Magic'];
const genres = ['Action','Adventure','Comedy','Drama','Ecchi','Fantasy','Horror','Mahou Shoujo','Mecha','Music','Mystery','Psychological','Romance','Sci-Fi','Slice of Life','Sports','Supernatural','Thriller'];
async function probe(kind, name){
  const q = kind==='tag'
    ? 'query($t:[String]){Page(perPage:3){media(type:ANIME,tag_in:$t,sort:POPULARITY_DESC,isAdult:false){id}}}'
    : 'query($g:String){Page(perPage:3){media(type:ANIME,genre:$g,sort:POPULARITY_DESC,isAdult:false){id}}}';
  const v = kind==='tag'?{t:[name]}:{g:name};
  const r=await fetch('https://graphql.anilist.co',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({query:q,variables:v})});
  const j=await r.json();
  if (j.errors) return 'ERR '+j.errors[0].message.slice(0,40);
  const n=(j.data?.Page.media||[]).length;
  return n? 'ok':'EMPTY';
}
(async()=>{
  const bad=[];
  for(const g of genres){ const s=await probe('genre',g); if(s!=='ok') bad.push('genre:'+g+' '+s); await new Promise(r=>setTimeout(r,350)); }
  for(const t of tags){ const s=await probe('tag',t); if(s!=='ok') bad.push('tag:'+t+' '+s); await new Promise(r=>setTimeout(r,350)); }
  console.log(bad.length? bad.join('\n') : 'all genres and tags return results');
})();
