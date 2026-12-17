async function q(query){const r=await fetch('https://graphql.anilist.co',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({query})});return r.json();}
(async()=>{
 const j=await q('query{MediaTagCollection{name isAdult}}');
 const names=(j.data&&j.data.MediaTagCollection||[]);
const want=/yuri|yaoi|harem|travel|magic|martial|space|survival|detective|power|school|vampire|demon|gore|war|militar|ninja|samurai|kid|shoun|shoujo|seinen|josei|isekai|isekai|cyber|post-apoc|histor|idol|mecha|music|psych|thriller|supernatural|sport|slice/i;
 console.log(names.filter(t=>want.test(t.name)).map(t=>t.name+(t.isAdult?'*':'')).join(' | '));
})();
