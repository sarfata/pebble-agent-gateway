import {readFile} from 'node:fs/promises';
import {homedir} from 'node:os';
const token=(await readFile(homedir()+'/.config/pebble-agent-gateway/sarf-publisher','utf8')).trim();
const [cmd,arg]=process.argv.slice(2);
if(!['invite','publish','revoke','inbox','ack'].includes(cmd)) throw Error('invite | publish card.json | inbox | ack ID | revoke');
const data=cmd==='publish'?JSON.parse(await readFile(arg,'utf8')):cmd==='ack'?{id:arg}:{};
const res=await fetch('https://pebble-agent-gateway.fly.dev/api/watch/'+cmd,{
  redirect:'error',method:cmd==='inbox'?'GET':'POST',
  headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
  body:cmd==='inbox'?undefined:JSON.stringify(data)
});
if(!res.ok)throw Error(cmd+' failed: '+res.status);
console.log(JSON.stringify(await res.json()));
