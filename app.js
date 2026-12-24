const $=(s,e=document)=>e.querySelector(s), $$=(s,e=document)=>[...e.querySelectorAll(s)];
const fmt=(n,d=2)=>{n=Number(n);if(!isFinite(n))return'—';const a=Math.abs(n);if(a>=1e9)return(n/1e9).toFixed(d)+'B';if(a>=1e6)return(n/1e6).toFixed(d)+'M';if(a>=1e3)return(n/1e3).toFixed(d)+'K';if(a>=1)return n.toFixed(d);if(a===0)return'0';return n.toPrecision(3)};
const usd=n=>n==null||!isFinite(n)?'—':'$'+fmt(n);
const short=a=>a?a.slice(0,6)+'…'+a.slice(-4):'';
function toast(m){const d=document.createElement('div');d.textContent=m;$('#toast').append(d);setTimeout(()=>d.remove(),4200);}
const FARM_ICON={TSLA:'🚜',NVDA:'🌽',AAPL:'🍎',GOOGL:'🐓',MSFT:'🪟',MSTR:'🟠',SPY:'🌾',QQQ:'🧺',SPCX:'🚀',META:'🐑',AMZN:'📦',NFLX:'🎬',TSM:'🧷',INTC:'🔩',MU:'💾',SNDK:'💿',SKHY:'🧠',MRVL:'🐏',CRCL:'💵',HOOD:'🏹',BMNR:'⛏️',BNC:'🟡',BABA:'🧧',PDD:'🛒',GME:'🎮',AMC:'🍿',MRNA:'💉',QNT:'🐐',EWY:'🇰🇷',SOXL:'⚡',TQQQ:'📈'};

const FATE_ICON={cull:'/assets/fate-cull.png',fence:'/assets/fate-fence.png',milk:'/assets/fate-milk.png',graze:'/assets/fate-graze.png',golden:'/assets/fate-golden.png'};

function drawSpark(t,hist,last){
  const spl=document.getElementById('spl_'+t),chg=document.getElementById('chg_'+t);
  if(!spl)return;
  let pts=(hist&&hist.length?hist:[]).map(Number).filter(isFinite);
  if(pts.length<2&&last>0)pts=[last,last];
  if(pts.length<2){spl.setAttribute('points','');if(chg)chg.textContent='';return;}
  pts=pts.slice(-40);
  const W=120,H=30,pad=3,mn=Math.min(...pts),mx=Math.max(...pts),rng=(mx-mn)||1,step=W/(pts.length-1);
  spl.setAttribute('points',pts.map((v,i)=>`${(i*step).toFixed(1)},${(H-pad-(v-mn)/rng*(H-2*pad)).toFixed(1)}`).join(' '));
  const up=pts[pts.length-1]>=pts[0];
  spl.setAttribute('stroke',up?'#2f9e44':'#e03131');
  if(chg){const d=pts[0]?(pts[pts.length-1]-pts[0])/pts[0]*100:0;chg.textContent=(d>=0?'+':'')+d.toFixed(2)+'%';chg.className='chg '+(up?'up':'down');}
}

let STATE=null, ME=null, PICK={stock:null,fate:null}, ACCT=null, PROV=null;

function provider(){return window.okxwallet||window.ethereum||null}
async function connect(){
  PROV=provider(); if(!PROV){toast('No wallet found. Install OKX or MetaMask.');return;}
  try{
    const a=await PROV.request({method:'eth_requestAccounts'}); ACCT=a[0];
    const cid=await PROV.request({method:'eth_chainId'});
    if(cid!=='0x38'){try{await PROV.request({method:'wallet_switchEthereumChain',params:[{chainId:'0x38'}]});}catch(e){}}
    $('#connect').textContent=short(ACCT);
    PROV.on&&PROV.on('accountsChanged',x=>{ACCT=x[0]||null;$('#connect').textContent=ACCT?short(ACCT):'Connect wallet';loadMe();});
    loadMe(); renderBallotUI();
  }catch(e){toast('Connection cancelled.')}
}
async function sign(msg){return await PROV.request({method:'personal_sign',params:[msg,ACCT]});}

async function loadState(){
  try{const r=await fetch('/api/state?cb='+Date.now(),{cache:'no-store'});STATE=await r.json();renderState();}catch(e){}
}
async function loadMe(){
  if(!ACCT)return;
  try{const r=await fetch('/api/me?a='+ACCT+'&cb='+Date.now(),{cache:'no-store'});ME=await r.json();renderMe();}catch(e){}
}

function renderState(){
  const s=STATE; if(!s)return;
  const tok=s.token;
  // hero
  if(tok){
    $('#hPrice').textContent=usd(s.token.priceUsd);$('#hMc').textContent='market cap '+usd(s.token.mcUsd);
    const ca=tok.ca;$('#caChip').textContent='CA '+short(ca);$('#footCa').textContent=ca;
    const url=tok.url||('https://flap.sh/bnb/'+ca);$('#buyLink').href=url;$('#buyLink2').href=url;
    $('#liveChip').innerHTML='🐐 $'+tok.symbol+' · Flap tax token · BNB Chain';
    $('#pauseBanner').classList.add('hidden');
  }else{
    $('#pauseBanner').classList.remove('hidden');
    if(s.paused)$('#pauseMsg').innerHTML='🌾 The farm is paused while <b>$GOAT</b> is prepared on Flap. Voting unlocks at launch.';
  }
  $('#hPot').textContent=fmt(s.pot.goat)+' GOAT';$('#hPotUsd').textContent=usd(s.pot.usd)+' · bought-back $GOAT';
  const lf=(s.fates||[]).find(f=>f.k===s.ballot.leadFate);
  $('#hFate').textContent=lf?(lf.emoji+' '+lf.label):'—';
  $('#hFateW').textContent=lf?(lf.wallets+' voters'):'no ballots yet';
  $('#hVoters').textContent=(s.voters||0)+' voters this bell';
  // stock grid
  const g=$('#stockGrid');
  if(!g.dataset.built){
    g.innerHTML=(s.stocks||[]).map(st=>`<div class="stile" data-t="${st.t}" onclick="pickStock('${st.t}')">
      <div class="pc" id="pc_${st.t}"></div><div class="lead-badge hidden" id="lb_${st.t}">LEAD</div>
      <div class="t">${FARM_ICON[st.t]||'🐐'} ${st.t}</div><div class="n">${st.n}</div>
      <div class="pxrow"><span class="px" id="px_${st.t}">—</span><span class="chg" id="chg_${st.t}"></span></div>
      <svg class="spark" id="spk_${st.t}" viewBox="0 0 120 30" preserveAspectRatio="none"><polyline id="spl_${st.t}"></polyline></svg>
      <div class="bar"><i id="bar_${st.t}" style="width:0%"></i></div></div>`).join('');
    g.dataset.built='1';
  }
  const mk=s.markets||{px:{}};
  (s.stocks||[]).forEach(st=>{
    const px=mk.px&&mk.px[st.t];$('#px_'+st.t).textContent=px?usd(px.usd):'—';
    drawSpark(st.t,(mk.hist&&mk.hist[st.t])||[],px&&px.usd);
    const pc=(s.ballot.stocks&&s.ballot.stocks[st.t])||0;
    $('#pc_'+st.t).textContent=pc?pc.toFixed(1)+'%':'';
    $('#bar_'+st.t).style.width=Math.min(100,pc)+'%';
    $('#lb_'+st.t).classList.toggle('hidden',s.ballot.lead!==st.t);
  });
  // fates
  const fl=$('#fateList');
  fl.innerHTML=(s.fates||[]).map(f=>`<div class="fate ${PICK.fate===f.k?'on':''}" data-k="${f.k}" onclick="pickFate('${f.k}')">
    <div class="em"><img src="${FATE_ICON[f.k]||''}" alt="${f.emoji}" loading="lazy" onerror="this.replaceWith(document.createTextNode(this.alt))"></div><div style="flex:1"><div class="ti"><span>${f.label}</span><span class="pc">${f.pct?f.pct.toFixed(1)+'%':''}</span></div>
    <div class="bl">${f.blurb}</div></div></div>`).join('');
  // treasury
  $('#fundAddr').textContent=s.treasury.wallet;$('#fundBnb').textContent=fmt(s.treasury.bnb,3)+' BNB';
  const st=s.stats||{};
  $('#stStock').textContent=fmt(Number(st.stockBnb||0)/1e18,3)+' BNB';
  $('#stBuyback').textContent=fmt(Number(st.boughtBackBnb||0)/1e18,3)+' BNB';
  $('#stBells').textContent=st.bells||0;
  const dec=tok?tok.decimals:18;
  $('#stBurned').textContent=fmt(Number(st.burned||0)/10**dec)+' GOAT';
  $('#stPoured').textContent=fmt(Number(st.poured||0)/10**dec)+' GOAT';
  $('#stRooted').textContent=fmt(Number(st.rootedBnb||0)/1e18,3)+' BNB';
  const hold=s.treasury.holdings||[];
  $('#holdings').innerHTML=hold.length?hold.map(h=>`<div class="kv"><span>${FARM_ICON[h.t]||'🐐'} ${h.t}</span><b>${fmt(h.held)}</b></div>`).join(''):'The first tax fills the store.';
  // almanac
  const led=s.ledger||[];
  $('#almanac').innerHTML=led.length?led.map(b=>{
    const f=(s.fates||[]).find(x=>x.k===b.winFate)||{emoji:'🌾',label:b.winFate};
    return `<tr><td class="mono">#${b.id}</td><td>${FARM_ICON[b.winStock]||'🐐'} ${b.winStock||'—'}</td><td>${f.emoji} ${f.label}</td><td>${fmt(Number(b.pot||0)/10**dec)} GOAT</td><td style="text-align:right">${b.voters||0}</td></tr>`;
  }).join(''):'<tr><td colspan="5" class="muted">The first bell rings 30 minutes after launch.</td></tr>';
  renderBallotUI();
  tickCountdown();
}

function renderMe(){
  if(!ME)return;
  $('#meBal').textContent=fmt(ME.balance)+' GOAT';
  $('#meStreak').textContent=ME.streak||0;
  $('#meMult').textContent='×'+(ME.mult||1).toFixed(1);
  $('#meWeight').textContent=fmt(ME.weight/1e18);
  $('#barnUsd').textContent=usd(ME.claimableUsd||0);
  const b=ME.barn||[];
  $('#barnRows').innerHTML=b.length?b.map(x=>`<tr><td>${FARM_ICON[x.asset]||'🐐'} ${x.asset}${x.name?' · '+x.name:''}</td><td>${fmt(x.amount)}</td><td style="text-align:right">${usd(x.value)}</td></tr>`).join(''):'<tr><td colspan="3" class="muted">Your barn is empty — vote and hold to fill it.</td></tr>';
  $('#claimBtn').disabled=!(ME.claimableUsd>=0.25&&ME.live);
  const cl=ME.claims||[];
  $('#meClaims').innerHTML=cl.length?cl.map(c=>`<div class="kv" style="font-size:13px"><span>${new Date(c.at).toLocaleTimeString()}</span><b>${c.assets.join(', ')}</b></div>`).join(''):'Nothing claimed yet.';
  if(ME.ballot){PICK.stock=ME.ballot.stock;PICK.fate=ME.ballot.fate;}
  renderBallotUI();
}

function pickStock(t){PICK.stock=t;renderBallotUI();}
function pickFate(k){PICK.fate=k;renderBallotUI();}
function renderBallotUI(){
  $$('.stile').forEach(e=>e.classList.toggle('on',e.dataset.t===PICK.stock));
  $$('.fate').forEach(e=>e.classList.toggle('on',e.dataset.k===PICK.fate));
  const st=STATE&&STATE.stocks&&STATE.stocks.find(s=>s.t===PICK.stock);
  $('#pickStock').textContent=st?((FARM_ICON[st.t]||'')+' '+st.t):'—';
  const f=STATE&&STATE.fates&&STATE.fates.find(x=>x.k===PICK.fate);
  $('#pickFate').textContent=f?(f.emoji+' '+f.label):'—';
  const btn=$('#sealBtn');
  if(!ACCT){btn.textContent='Connect wallet';btn.disabled=false;btn.onclick=connect;$('#ballotHint').textContent='Connect a wallet holding $GOAT to seal a ballot.';return;}
  const ready=PICK.stock&&PICK.fate&&STATE&&STATE.token;
  btn.textContent=STATE&&STATE.token?'Seal your ballot':'Opens at launch';
  btn.disabled=!ready; btn.onclick=seal;
  $('#ballotHint').textContent=ME&&ME.ballot?('Sealed: '+ME.ballot.stock+' + '+ME.ballot.fate+'. Change any time.'):'Pick one bStock and one fate, then seal.';
}
async function seal(){
  if(!ACCT){connect();return;}
  if(!PICK.stock||!PICK.fate){toast('Pick a bStock and a fate.');return;}
  const bell=STATE.session.id;
  const msg=`Goat Farm — seal your ballot\nwallet: ${ACCT}\nstock: ${PICK.stock}\nfate: ${PICK.fate}\nbell: ${bell}`;
  try{
    const sig=await sign(msg);
    const r=await fetch('/api/vote',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({wallet:ACCT,stock:PICK.stock,fate:PICK.fate,sig})});
    const j=await r.json();
    if(j.ok){toast('Ballot sealed 🐐');loadState();loadMe();}else toast(j.error||'Vote failed');
  }catch(e){toast('Signature cancelled.')}
}
async function claim(){
  if(!ACCT){connect();return;}
  const bucket=Math.floor(Date.now()/120000);
  const msg=`Goat Farm — claim my barn\nwallet: ${ACCT}\nwindow: ${bucket}`;
  try{
    const sig=await sign(msg);
    const r=await fetch('/api/claim',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({wallet:ACCT,sig})});
    const j=await r.json();
    if(j.ok){toast('Barn claimed 🥛');loadMe();}else toast(j.error||'Claim failed');
  }catch(e){toast('Signature cancelled.')}
}
$('#claimBtn').onclick=claim;
$('#connect').onclick=connect;

let endAt=0;
function tickCountdown(){ if(STATE&&STATE.session&&STATE.session.end)endAt=STATE.session.end; }
setInterval(()=>{
  if(!endAt){$('#hBell').textContent=STATE&&STATE.token?'—':'at launch';return;}
  let s=Math.max(0,Math.floor((endAt-Date.now())/1000));
  const m=String(Math.floor(s/60)).padStart(2,'0'),ss=String(s%60).padStart(2,'0');
  $('#hBell').textContent=m+':'+ss;
},1000);

loadState(); setInterval(loadState,12000);
setInterval(loadMe,15000);
// keep the keeper warm
setInterval(()=>fetch('/api/tick').catch(()=>{}),60000);