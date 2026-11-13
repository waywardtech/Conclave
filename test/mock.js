// Builds mock pages that copy the page structure of ChatGPT / Claude / Gemini, with a fake streaming bot.
export function mockHtml(site) {
  const shells = {
    chatgpt: `<main><div id="thread"></div><form id="f"><input type="file" multiple style="display:none">
      <div id="prompt-textarea" class="ProseMirror" contenteditable="true"></div>
      <span id="btnSlot"><button type="button" data-testid="send-button" disabled>Send</button></span></form></main>`,
    claude: `<main><div id="thread"></div><fieldset><input type="file" data-testid="file-upload" style="display:none">
      <div class="ProseMirror" contenteditable="true"></div>
      <span id="btnSlot"><button type="button" aria-label="Send message" disabled>Send</button></span></fieldset></main>`,
    gemini: `<main><div id="thread"></div><div class="box"><rich-textarea><div class="ql-editor" contenteditable="true" role="textbox"></div></rich-textarea>
      <span id="btnSlot"><button type="button" class="send-button" aria-label="Send message">Send</button></span></div></main>`,
  };
  return `<!doctype html><html><head><title>Mock ${site}</title><style>
    body{font-family:sans-serif;margin:0;padding:10px;background:#fafafa} #thread>div{border:1px solid #ddd;margin:6px 0;padding:6px;background:#fff;white-space:pre-wrap}
    [contenteditable]{border:1px solid #999;min-height:40px;padding:6px;background:#fff}
  </style></head><body><h3>Mock ${site}</h3>${shells[site]}<script>
  const SITE=${JSON.stringify(site)};
  const IMG='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAHgAAAB4CAIAAAC2BqGFAAACYklEQVR4nO3dwU0DMRBA0QRRESVwpoKcqIBiqIATFeRMCdRCCRwsoSgRIsQzf2zv/2dQ7MdgVlmF3X8dDzvL7656AVtJaCihoYSGEhpKaCihoYSGEhpKaCihoYSGEhpKaCihoYSGEhpKaCihoe6rF/B3T+8v13zZ8fCavZKe9mPenL0S97cGRB8LutP3snHEh4AO972sXLwYGiA+rZC7DBomPq2Eu+byrlC56tXpia4lPoscbXSih1LesevhoEdTbmGrIo6OMYnPyj5G0id6CuVd/jpzoWdRbqWuNhF6LuVW3pp9mxQqC3rGcW4lrTwFel7lVsb646FnV26F78IzGioYeo1xbsXuJRJ6JeVW4I48OqDCoNcb51bUvpxoqBjoVce5FbI7JxpKaKgA6LXPjVb/Hp1oKKGheu8Z3vw79fH20PO6PT0+f972jT33FZ1oKKGhhIbqgt7Chd1pPft1oqGEhhIaSmgooaGEhhIaSmgooaGEhhIaSmioLujyD1jD+cb/BAkNJTRUwAc6N/L2f+cfJCcaSmioAOgtXOT179GJhhIaKgZ67dMjZHdONFQY9KpDHbUvJxoqEnq9oQ7cUfBEr2QduxePDqh46DWGOnwXKRM9u3XG+rOOjnmtk1buGQ2VCD3jUOetOXei57JOXW360TGLdfY6uf8fPeytRWYUuD+GY442tir0qmM0a3I9NQ9TKD9G+B95zXV07WiXvLrPYYHyyUJQQ0D/5LOy6Hz6W0E+z9D+kW+TQgkNJTSU0FBCQwkNJTSU0FBCQwkNJTSU0FBCQwkNJTSU0FBCQwkN9Q1K+7S9sDk87wAAAABJRU5ErkJggg==';
  const sleep=ms=>new Promise(r=>setTimeout(r,ms));
  const ed=document.querySelector('[contenteditable]');
  let myName='Participant', others=[], files=[], turn=0;
  const fi=document.querySelector('input[type=file]');
  if(fi) fi.addEventListener('change',()=>{files=[...fi.files].map(f=>f.name);});
  ed.addEventListener('input',()=>{const b=document.querySelector('#btnSlot button'); if(SITE!=='gemini') b.disabled=!ed.innerText.trim();});
  function reply(text){
    if(window.__loop) return 'I agree with @'+window.__loop+', as I said before.'; // LOOP: same reply every time, calling on the other seat
    if(text.includes('summary request')) return '- Point one from the reply\\n- Point two with a decision\\n- Ask: choose the scope';
    if(text.includes('adjourning')) return 'Pickup: my position is '+myName+' favours focus. Still owe: the costing. Next question: what is the deadline?';
    if(text.includes('ASSETTEST')) return 'Here is the outline. [[ASSET: Chapter 1 outline]]\\n\\n- Scene one\\n- Scene two';
    if(SITE==='gemini' && text.includes('LONGTEST') && !window.__longDone){ window.__longDone=true; return Array.from({length:320},(_,i)=>'word'+(i%9)).join(' ')+'. Final sentence of the long reply.'; }
    if(text.includes('CONCLAVE MEETING BRIEFING')){
      myName=(text.match(/Your name: (.+)/)||[])[1]||myName;
      const sec=(text.split('## Who else is here')[1]||'').split('##')[0]; others=[...sec.matchAll(/^- ([^:\\n]+): /gm)].map(m=>m[1]).filter(n=>n!==myName);
      return myName+', present. '+(files.length?'I have received '+files.join(', ')+'. ':'')+'Ready to weigh in with a **numbers-first** view.';
    }
    if(text.includes('BALLOT')){ const pick={chatgpt:1,claude:2,gemini:2}[SITE]; return 'On balance option '+pick+' has the best ratio of impact to effort. [[VOTE: '+pick+']]'; }
    turn++;
    if(text.includes('does anyone wish to speak')) return SITE==='gemini'?'[[HAND]] Risk of overcommitting':'[[PASS]]';
    const mention = (SITE==='chatgpt' && turn===2 && others[1]) ? ' @'+others[1]+', do you agree?' : '';
    return 'Speaking as '+myName+': here is my take.\\n\\n- First, focus beats breadth.\\n- Second, ship the smallest version.\\n\\n[[PROPOSE: '+myName+' idea #'+turn+']]'+mention+(text.includes('Facilitator: end your reply')?' [[BOARD: Item 1 open. Positions: '+myName+' favours focus.]]':'');
  }
  async function send(){
    const text=ed.innerText; if(!text.trim()) return;
    const u=document.createElement('div'); u.className='user'; u.textContent='USER: '+text; thread.appendChild(u);
    ed.innerHTML=''; ed.dispatchEvent(new Event('input'));
    const slot=document.getElementById('btnSlot');
    const stop={chatgpt:'<button type="button" data-testid="stop-button">Stop</button>',claude:'<button type="button" aria-label="Stop response">Stop</button>',gemini:'<button type="button" class="send-button stop" aria-label="Stop response">Stop</button>'}[SITE];
    const sendHtml=slot.innerHTML; slot.innerHTML=stop; if(window.__hang) return; // HANG: stuck 'generating', never finishes
    const r=document.createElement('div'); let body;
    if(SITE==='chatgpt'){ r.setAttribute('data-message-author-role','assistant'); body=document.createElement('div'); body.className='markdown'; r.appendChild(body);}
    if(SITE==='claude'){ r.setAttribute('data-is-streaming','true'); body=document.createElement('div'); body.className='font-claude-response'; r.appendChild(body);}
    if(SITE==='gemini'){ r.innerHTML='<model-response><message-content><div class="markdown"></div></message-content></model-response>'; body=r.querySelector('.markdown');}
    thread.appendChild(r);
    if(text.includes('STALLTEST') && !window.__stalled){ window.__stalled=true; slot.innerHTML=sendHtml; return; } // hang: empty reply, never finishes
    await sleep(700);
    const out=reply(text); const words=out.split(/(\\s+)/);
    for(let i=0;i<words.length;i+=4){ body.textContent=words.slice(0,i+4).join(''); await sleep(60); }
    if(text.includes('IMAGETEST') && !window.__imgDone){ window.__imgDone=true; body.innerHTML='<p>Here is a sketch of the cover.</p>'; const im=document.createElement('img'); im.alt='cover sketch'; im.src=IMG; body.appendChild(im); body.appendChild(document.createElement('p')).textContent='Palette: blue on warm orange.'; slot.innerHTML=sendHtml; const bb=slot.querySelector('button'); if(SITE!=='gemini') bb.disabled=true; return; }
    body.innerHTML=out.split('\\n\\n').map(p=>p.startsWith('- ')?'<ul>'+p.split('\\n').map(l=>'<li>'+l.slice(2)+'</li>').join('')+'</ul>':'<p>'+p.replace(/\\*\\*(.+?)\\*\\*/g,'<strong>$1</strong>')+'</p>').join('');
    if(SITE==='claude') r.setAttribute('data-is-streaming','false');
    // STUCKTEST (once, ChatGPT only): the reply finishes but the stop button stays up, like the real stuck state
    const stuck = SITE==='chatgpt' && text.includes('STUCKTEST') && !window.__stuckDone;
    if(stuck){ window.__stuckDone=true; setTimeout(()=>{ slot.innerHTML=sendHtml; }, 45000); } else { slot.innerHTML=sendHtml; }
    files=[];
    const b=slot.querySelector('button'); if(SITE!=='gemini') b.disabled=true;
  }
  document.addEventListener('click',e=>{const b=e.target.closest('#btnSlot button'); if(b && !b.matches('[data-testid=stop-button],[aria-label="Stop response"]')) send();});
  </script></body></html>`;
}
