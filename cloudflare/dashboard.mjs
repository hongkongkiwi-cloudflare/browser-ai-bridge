import { providers, types } from "./protocol.mjs";
export function dashboard() {
  return new Response(
    String.raw`<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Browser AI Bridge</title>
<style>
*{box-sizing:border-box}body{margin:0 auto;padding:8vh 22px;max-width:780px;background:#f2f5f4;color:#172d2b;font:16px/1.55 system-ui}
header,footer{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
header{border-bottom:1px solid #c9d7d4;padding-bottom:20px}header strong{letter-spacing:-.04em;font-size:21px}
button,select,textarea{font:inherit;color:inherit;border:1px solid #bdcecb;border-radius:10px;background:white;padding:10px 16px}
button{cursor:pointer;font-weight:600}button[type=submit]{background:#11685b;color:white;border:none}button:disabled{opacity:.55;cursor:default}
h1{font-size:clamp(26px,5vw,38px);letter-spacing:-.045em;margin:38px 0 8px}p{margin:0 0 24px;color:#475e5a}
textarea{width:100%;padding:18px;resize:vertical;margin:8px 0 12px}output{display:block;white-space:pre-wrap;overflow-wrap:anywhere;margin-top:24px}
label{font-weight:600}small{color:#49635f}
.row{display:flex;gap:10px;flex-wrap:wrap;margin:12px 0}.row select{flex:1;min-width:120px}input{max-width:100%;font:inherit}fieldset{border:0;margin:16px 0;padding:0}fieldset label{font-size:14px;font-weight:400;display:inline-block;padding:4px 9px 4px 0}summary{cursor:pointer}button{font-size:15px}output{border-top:1px solid #c9d7d4;padding-top:16px}output:empty{display:none}
</style><header><strong>Browser AI Bridge</strong><button id="refresh">Refresh status</button></header>
<main><h1 id="status">Checking local browser…</h1><p id="detail"></p>
<form><div class="row"><select aria-label="Assistant" id="provider">${providers.map((p) => '<option value="' + p + '">' + p + "</option>").join("")}</select>
<select aria-label="Mode" id="mode"><option value="auto">Auto</option><option value="fast">Fast</option><option value="thinking">Thinking</option><option value="pro">Pro</option></select>
<select aria-label="Session" id="session"><option value="">One turn</option></select></div>
<div class="row"><button type="button" id="start">Start session</button><button type="button" id="close">Close session</button><button type="button" id="auth">Check login</button></div>
<details><summary>Compare with other assistants</summary>
<fieldset id="others">${providers.map((p) => '<label><input type="checkbox" value="' + p + '"> ' + p + "</label>").join("")}</fieldset></details>
<label for="prompt">Prompt</label><textarea id="prompt" rows="5" required maxlength="150000" placeholder="Ask your assistant…"></textarea>
<footer><input aria-label="Attach a file" type="file" id="file" accept="${types.join(",")}"><button id="send" type="submit" disabled>Send prompt</button></footer></form>
<output aria-live="polite"></output></main><script>
const el=id=>document.getElementById(id),out=document.querySelector('output'),session=el('session'),provider=el('provider');
let busy=false,online=false;
function sync(){
for(const id of ['start','close','auth','send'])el(id).disabled=busy||!online;
el('close').disabled ||= !session.value;
provider.disabled=el('others').disabled=el('start').disabled=busy||!online||!!session.value;
el('send').textContent=session.value?'Continue session':'Send prompt';
}
async function call(data){
const r=await fetch('/ask',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)});
const result=await r.json();if(!r.ok)throw Error(result.error||'Request failed');return result;
}
async function check(preferred=session.value){
try{const r=await fetch('/status');if(!r.ok)throw Error();online=(await r.json()).status==='connected';
el('status').textContent=online?'Relay connected':'Relay offline';
el('detail').textContent=online?'Requests use the selected accounts on your computer. Check login before sending private information.':'Start the relay on your computer, then refresh status.';
if(online){const rows=await call({op:'list'});session.replaceChildren(new Option('One turn',''));for(const row of rows){const opt=new Option(row.providerId+' · '+row.id.slice(0,8),row.id);opt.dataset.provider=row.providerId;session.add(opt)}
session.value=preferred;if(!session.value)session.selectedIndex=0;session.onchange()}
}catch{online=false;el('status').textContent='Unable to check status';el('detail').textContent='Refresh to check your Access session and relay.'}
sync()}
session.onchange=()=>{if(session.value)provider.value=session.selectedOptions[0].dataset.provider;sync()};
el('refresh').onclick=()=>check();
async function run(action){if(busy||!online)return;busy=true;sync();out.textContent='Working…';try{await action()}catch(e){out.textContent=e.message}finally{busy=false;sync()}}
el('start').onclick=()=>run(async()=>{const r=await call({op:'create',provider:provider.value,mode:el('mode').value});await check(r.sessionId);out.textContent='Session started.'});
el('close').onclick=()=>run(async()=>{await call({op:'close',sessionId:session.value});await check('');out.textContent='Session closed.'});
el('auth').onclick=()=>run(async()=>{const r=await call({op:'auth',providers:[provider.value]});out.textContent=provider.value+' · '+r.providers[provider.value].state});
document.querySelector('form').onsubmit=e=>{e.preventDefault();run(async()=>{
const selected=[...new Set([provider.value,...[...document.querySelectorAll('#others input:checked')].map(n=>n.value)])];
const data={prompt:el('prompt').value,mode:el('mode').value,...(session.value?{sessionId:session.value}:selected.length>1?{op:'parallel',providers:selected}:{provider:provider.value})};
const file=el('file').files[0];
if(file){if(file.size>5500000)throw Error('Choose a file under 5.5 MB.');data.images=[await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsDataURL(file)})]}
const d=await call(data);const render=a=>[a.provider,a.warning,a.response||a.reason].filter(Boolean).join('\n');
out.textContent=d.answers?d.answers.map(render).join('\n\n'):render(d)||JSON.stringify(d);
})};
check();
</script></html>`,
    {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        "content-security-policy":
          "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      },
    },
  );
}
