var cfg=require('./config'),busy=false;

function paint(card){
 if(!card){Pebble.sendAppMessage({ID:'',END:0});return;}
 var rows=card.scene.map(function(row){
  var a=row.slice(); a[0]=['box','text','clock','minutes'].indexOf(a[0]);a[5]=parseInt(a[5],16);
  return a.join(',')+'\n';
 }).join('');
 var face=card.face||{};
 Pebble.sendAppMessage({STYLE:face.style||'',CONTEXT:face.context||'',WEATHER:face.weather||'clear',
 COUNTDOWN:face.countdown?'yes':'',ID:card.id,TITLE:card.title,A:card.choices[0],B:card.choices[1]||'',C:card.choices[2]||'',SCENE:rows,END:card.expires});
}
function status(s){Pebble.sendAppMessage({STATUS:s});}
function request(path,data,done){
 var token=path==='pair'?data.code:localStorage.getItem('sarf-v3');
 if(path==='pair')data={scope:cfg.face?'now':'reply'};
 if(!token){status('Pair on phone');return;}
 if(busy){if(data)status('Busy - retry');return;}
 busy=true;
 var x=new XMLHttpRequest();
 x.open(data?'POST':'GET',cfg.base+'/api/watch/'+path,true);
 x.timeout=10000;
 x.setRequestHeader('Authorization','Bearer '+token);
 x.setRequestHeader('Content-Type','application/json');
 x.onload=function(){busy=false;
  if(x.status===409)return status(path==='message'?'Dictate again':'Replaced');
  if(x.status===429)return status('Wait a minute');
  if(x.status===400)return status('Check text');
  if(x.status!==200 && x.status!==202)return status(x.status===401?'Check pairing':'Relay unavailable');
  try{done(JSON.parse(x.responseText),x.status);}catch(e){status('Invalid response');}
 };
 x.onerror=x.ontimeout=function(){busy=false;status(data?'Unconfirmed':'Offline');};
 x.send(data?JSON.stringify(data):null);
}
function sync(){
 request('now',null,paint);
}
Pebble.addEventListener('ready',function(){sync();if(cfg.face){setTimeout(sync,6000);setInterval(sync,120000);}});
Pebble.addEventListener('appmessage',function(e){
 var p=e.payload;
 if(cfg.face){if(p.SYNC)sync();return;}
 if(p.NONCE){
  request('message',{nonce:p.NONCE,voice:p.VOICE},function(r,code){
   status(code===202 && r.queued===true && /^[a-zA-Z0-9_-]{16}$/.test(r.id)?'Queued':'Not queued');
  });
  return;
 }
 var d={id:p.ID};
 if(p.VOICE)d.voice=p.VOICE;else d.choice=p.PICK;
 request('reply',d,function(r,code){status(code===202 && r.queued===true?'Queued':'Not queued');});
});
Pebble.addEventListener('showConfiguration',function(){
 Pebble.openURL(cfg.base+'/watch/pair');
});
Pebble.addEventListener('webviewclosed',function(e){
 if(!e.response || e.response==='CANCELLED')return;
 var code=e.response.trim();
 if(!/^[a-zA-Z0-9_-]{16}$/.test(code))return status('Check pairing');
 request('pair',{code:code},function(r){
  localStorage.setItem('sarf-v3',r.token);
  sync();
 });
});
