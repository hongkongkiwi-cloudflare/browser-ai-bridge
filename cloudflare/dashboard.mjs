export function dashboard(openbot = false) {
  return new Response(
    String.raw`<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Connections · Browser AI Bridge</title>
<style>
*{box-sizing:border-box}body{margin:0 auto;padding:6vh 20px 50px;max-width:820px;background:#f5f7f6;color:#152f2c;font:16px/1.55 system-ui}
header,section,li{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
header{border-bottom:1px solid #cfdad6;padding-bottom:16px}h1{letter-spacing:-.05em;font-size:2rem;margin:28px 0 2px}
p,small{color:#526964}p{margin:4px 0 20px}ul,section{padding:0 18px;border:1px solid #dae2de;background:white;border-radius:14px}section{padding:18px}ul{list-style:none}li{padding:13px 0}li+li{border-top:1px solid #e8efeb}button{cursor:pointer;border:1px solid #bdcdc6;border-radius:8px;padding:8px 12px;background:white;color:inherit;font-weight:600}
button:disabled{opacity:.55}code{overflow-wrap:anywhere}span{flex:1}strong{color:#086454}
</style><header><b>Browser AI Bridge</b><button id="refresh">Refresh</button></header>
<main><h1>Connections</h1><p id="state" role="status">Checking relay…</p>
<section><b id="browser">Browser status pending</b><small id="counts"></small></section>
<h2>Assistants</h2><p>Check a connection to open the local browser and verify sign-in. Sign in on the relay computer if prompted.</p>
<ul id="accounts"></ul>
${openbot ? '<h2>OpenBot</h2><p><a href="/openbot">Review incoming requests</a></p>' : ""}
<h2>Connect a client</h2><p>Use <code>browser_ai_bridge</code> in T3 Code or connect a Streamable HTTP MCP client to <code id="url"></code> with your API bearer token. Keep tokens in the client’s secret store.</p>
<small id="time"></small></main><script>
const el=id=>document.getElementById(id);
el('url').textContent=location.origin+'/api/ask?mcp';
let busy=false;
async function refresh(provider){
if(busy)return;busy=true;el('refresh').disabled=true;
try{
const response=await fetch('/connections',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(provider?{op:'auth',providers:[provider]}:{op:'diagnostics'})});
if(!response.ok)throw Error();
const data=await response.json();
if(provider){busy=false;return await refresh()}
const online=data.status==='connected';
el('state').textContent=online?'Relay connected':'Relay offline. Start the local relay to reconnect.';
el('browser').textContent='Browser · '+(data.profileBusy?'Login profile in use':data.browser==='disconnected'?'On demand':data.browser||'Unavailable');
el('counts').textContent=online?(data.sessions||0)+' sessions · '+(data.running||0)+' running · '+(data.queued||0)+' queued':'';
el('accounts').replaceChildren();
for(const p of data.providers||[]){
const row=document.createElement('li'),name=document.createElement('b'),status=document.createElement('span'),button=document.createElement('button');
const info=data.accounts?.[p];name.textContent=p;status.textContent=info?.disabled?'Disabled':(info?.state||'Unchecked')+(info?.checkedAt?' · '+new Date(info.checkedAt).toLocaleTimeString():'')+(info?.retryAfter?' · wait '+info.retryAfter+'s':'');
button.textContent='Check login';button.disabled=!online||!!info?.disabled||data.profileBusy;button.onclick=()=>refresh(p);row.append(name,status,button);el('accounts').append(row)}
el('time').textContent='Updated '+new Date().toLocaleTimeString()
}catch{el('state').textContent='Connection check failed. Refresh your Access session or check the relay.';el('accounts').replaceChildren();el('counts').textContent='';el('browser').textContent='Browser unavailable'}
finally{busy=false;el('refresh').disabled=false}}
el('refresh').onclick=()=>refresh();refresh();setInterval(()=>{if(!document.hidden)refresh()},60000)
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
