export function dashboard() {
  return new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8">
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
</style><header><strong>Browser AI Bridge</strong><button id="refresh">Refresh status</button></header>
<main><h1 id="status">Checking local browser…</h1><p id="detail"></p>
<form><label for="prompt">Prompt</label><textarea id="prompt" rows="6" required maxlength="32000" placeholder="Ask your assistant…"></textarea>
<footer><select aria-label="Assistant" id="provider"><option value="gemini">Gemini</option><option value="muse">Meta Muse</option></select>
<button id="send" type="submit" disabled>Send prompt</button></footer></form>
<output aria-live="polite"></output></main><script>
const el=id=>document.getElementById(id);
let busy=false,online=false;
async function check(){
try{const r=await fetch('/status');if(!r.ok)throw Error();online=(await r.json()).status==='connected';
el('status').textContent=online?'Local browser connected':'Local browser offline';
el('detail').textContent=online?'Prompts use the accounts signed in on your computer.':'Start the browser bridge and run node cloudflare/connect.mjs on your computer, then refresh status. No browser runs on Cloudflare.'}
catch{online=false;el('status').textContent='Unable to check status';el('detail').textContent='Reload this page to check your Access session.'}
el('send').disabled=!online||busy}
el('refresh').onclick=check;
document.querySelector('form').onsubmit=async e=>{e.preventDefault();if(!online||busy)return;busy=true;el('send').disabled=true;
const out=document.querySelector('output');out.textContent='Waiting for reply…';
try{const r=await fetch('/ask',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({provider:el('provider').value,prompt:el('prompt').value})});const d=await r.json();out.textContent=d.response||d.error||'No response.'}
catch{out.textContent='Connection lost. Check your assistant before retrying.'}finally{busy=false;await check()}};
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
