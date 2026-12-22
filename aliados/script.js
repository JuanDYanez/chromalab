// Formato de fila: nombre|precio|días hábiles|detalle  (campos vacíos permitidos)
const D=[
{id:'acrilicos',t:'Acrílicos',g:[{t:'Prótesis Total / Parcial',r:`Prótesis total|$150.000|3 - 4
Prótesis altoimpacto - Dientes Ivostar - Duratone|$190.000|3 - 4
Prótesis flexible|$210.000|3 - 4
Prótesis parcial|$130.000|3 - 4|1-4 unidades
Acker acrílico|$60.000|2 - 3|1 unidad
Acker flexible|$130.000|3 - 4|1 unidad
Prótesis total inmediata|$160.000|2 - 3
Prótesis parcial inmediata|$150.000|2 - 3|1-4 unidades
Enfilado + acrilado + terminado de prótesis híbrida|$320.000|3 - 4
Cubeta individual|$25.000|1 - 2
Plato base / rodete|$20.000|1 - 2
Rebase - Reparación|$60.000|2 - 3
Malla adicional a prótesis (prefabricada)|$30.000
Gancho Wipla|$20.000
Gancho flexible|$30.000
Barra lingüal|$25.000`}]},
{id:'temporales',t:'Temporales',g:[{t:'Temporales',r:`Temporal tipo Maryland|$40.000|3
Temporal en autocurado|$25.000|2 - 3
Temporal en termocurado|$35.000|2 - 3
Temporal atornillado|$45.000|2 - 3
Refuerzo metálico para temporales|$20.000`}]},
{id:'cadcam',t:'CAD CAM',g:[
{t:'Diseño',r:`Diseño de corona|$15.000 c/u|2
Diseño de barra/división|$170.000|2 - 3`},
{t:'PMMA',r:`Provisionales en PMMA multicapa|$70.000|3 - 4
Provisionales en PMMA monocapa|$70.000|3 - 4`},
{t:'Zirconio',r:`Cofia en zirconio|$140.000|4 - 5
Corona en zirconio monolítico|$150.000|4 - 5
Corona en zirconio con cutback|$180.000|4 - 5
Corona en zirconio sobre implante|$160.000|4 - 5
Puente Maryland en zirconio monolítico|$230.000|4 - 5
Incrustación/carilla en zirconio monolítico|$160.000|4 - 5`},
{t:'Disilicato EMAX',r:`Corona en EMAX monolítico|$230.000|4 - 5
Corona en EMAX con cutback|$250.000|4 - 5
Incrustación/carilla en EMAX|$230.000|4 - 5`},
{t:'Metal-cerámica',r:`Corona metal-cerámica|$230.000|4 - 5
Corona metal-cerámica atornillada|$250.000|4 - 5`},
{t:'Impresión 3D - Resina',r:`Modelo 3D hueco|$40.000|1 - 2
Tejido blando 3D|$12.000|1 - 2
Resina de prueba|$7.000 c/u|2 - 3
Corona/carilla/resina calcinable|$11.000 c/u|2 - 3
Provisionales en resina|$45.000|2 - 3`}]},
{id:'otros',t:'Otros servicios',g:[{t:'Otros servicios',r:`Encerados de diagnóstico|$15.000 c/u
Montaje de cerámica rosada|$28.000 c/u
Personalización de Abutment|$50.000|1 - 2`}]}
];
const norm=s=>s.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();
const root=document.getElementById('catalogo'),chips=document.getElementById('chips'),q=document.getElementById('q'),vacio=document.getElementById('vacio');
let cat='todos';
root.innerHTML=D.map(c=>`<section id="${c.id}" data-cat="${c.id}"><h2>${c.t}</h2>${c.g.map(g=>`<div class="card"><h3><span>${g.t}</span><span class="col">Precio</span>${g.r.split('\n').some(l=>l.split('|')[2])?'<span class="col t">Tiempo</span>':''}</h3>${g.note?`<p class="note">${g.note}</p>`:''}<ul>${g.r.split('\n').map(l=>{const[n,p,d,x]=l.split('|');return `<li data-k="${norm(n+' '+(x||'')+' '+g.t)}"><div class="n">${n}${x?`<small>${x}</small>`:''}</div><span class="p">${p}</span>${d?`<span class="d">${d} días hábiles</span>`:'<span class="d"></span>'}</li>`}).join('')}</ul>${g.foot?`<p class="foot-note">${g.foot}</p>`:''}</div>`).join('')}</section>`).join('');
chips.innerHTML=[['todos','Todos'],...D.map(c=>[c.id,c.t])].map(([id,t])=>`<button type="button" data-id="${id}" aria-pressed="${id==='todos'}">${t}</button>`).join('');
function filtrar(){
  const t=norm(q.value.trim());let total=0;
  // Con texto en el buscador se busca en TODAS las categorías; sin texto aplica la categoría elegida
  const activa=t?'todos':cat;
  chips.querySelectorAll('button').forEach(x=>x.setAttribute('aria-pressed',x.dataset.id===activa));
  root.querySelectorAll('section').forEach(s=>{
    const okCat=activa==='todos'||s.dataset.cat===activa;let vis=0;
    s.querySelectorAll('.card').forEach(card=>{
      let n=0;card.querySelectorAll('li').forEach(li=>{const ok=okCat&&li.dataset.k.includes(t);li.hidden=!ok;if(ok)n++});
      card.hidden=!n;vis+=n});
    s.hidden=!vis;total+=vis});
  vacio.hidden=total>0;
}
chips.addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;cat=b.dataset.id;q.value='';filtrar()});
q.addEventListener('input',filtrar);
q.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();filtrar();const f=root.querySelector('section:not([hidden])');if(f)f.scrollIntoView({behavior:'smooth'})}});

// Botón flotante de WhatsApp: aparece cuando el botón del hero sale de la pantalla
const wa=document.querySelector('.wa'),fl=wa.cloneNode(true);
fl.classList.add('wa-float');fl.setAttribute('aria-label','Contáctanos por WhatsApp');
document.body.appendChild(fl);
new IntersectionObserver(([e])=>fl.classList.toggle('show',!e.isIntersecting)).observe(wa);
