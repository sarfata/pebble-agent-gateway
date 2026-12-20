var cfg=require('./config'),examples=require('./examples'),busy=false;
function now(){return Math.floor(Date.now()/1000);}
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
 var token=localStorage.getItem('device');
 if(!token){status('Pair on phone');return;}
 if(busy)return;
 busy=true;
 var x=new XMLHttpRequest();
 x.open(data?'POST':'GET',cfg.base+'/api/watch/'+path,true);
 x.timeout=10000;
 x.setRequestHeader('Authorization','Bearer '+token);
 x.setRequestHeader('Content-Type','application/json');
 x.onload=function(){busy=false;
  if(x.status===409)return status('Replaced');
  if(x.status!==200 && x.status!==202)return status(x.status===401?'Check pairing':'Relay unavailable');
  try{done(JSON.parse(x.responseText));}catch(e){status('Invalid response');}
 };
 x.onerror=x.ontimeout=function(){busy=false;status(data?'Unconfirmed':'Offline');};
 x.send(data?JSON.stringify(data):null);
}
function sync(){
 if(cfg.base)return request('now',null,paint);
 var c=examples[Math.floor(now()/10)%examples.length];if(c.expires)return; examples.forEach(function(item){item.expires=0;});c.id="demo";c.expires=now()+c.ttl;paint(c);
}
Pebble.addEventListener('ready',function(){sync();if(cfg.face)setInterval(sync,cfg.base?120000:1000);});
Pebble.addEventListener('appmessage',function(e){
 var p=e.payload;
 if(!cfg.base)return status('Demo only');
 var d={id:p.ID};
 if(p.VOICE)d.voice=p.VOICE;else d.choice=p.PICK;
 request('reply',d,function(r){status(r.queued?'Queued':'Not queued');});
});
Pebble.addEventListener('showConfiguration',function(){
 var page='<meta name="viewport" content="width=device-width"><h2>Sarf / '+cfg.base+'</h2><p>Dedicated watch token only</p><input type=password id=t><button onclick="location.href=\'pebblejs://close#\'+encodeURIComponent(document.getElementById(\'t\').value)">Pair</button>';
 Pebble.openURL('data:text/html;charset=utf-8,'+encodeURIComponent(page));
});
Pebble.addEventListener('webviewclosed',function(e){
 if(e.response && e.response!=='CANCELLED'){localStorage.setItem('device',decodeURIComponent(e.response).trim());sync();}
});
