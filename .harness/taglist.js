async function q(query){const r=await fetch('https://graphql.anilist.co',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({query})});return r.json();}
(async()=>{
 const j=await q('query{MediaTagCollection{name}}');
 const names=(j.data&&j.data.MediaTagCollection||[]).map(t=>t.name);
 console.log('count',names.length, j.errors?JSON.stringify(j.errors[0]):'');
 const want=['Boys','Girls','Love','Kid','Shon','Sein','Jose','Shou','Isakai','Isekai','Harem','Reincarn','Time','Cyber','Post','Historic','Idol','Mecha','Mahou','Music','Psych'];
 console.log(names.filter(n=>want.some(w=>n.toLowerCase().includes(w.toLowerCase()))).join(' | '));
})();
