import examples from './src/pkjs/examples.js';
import {readFile} from 'node:fs/promises';
const {WATCH_URL:origin,WATCH_AGENT_TOKEN:token,WATCH_RING:ring}=process.env;
const arg=process.argv[2];
if(!/^https:\/\/[a-z0-9.-]+$/.test(origin)||!token||!ring||!arg)throw Error('Set WATCH_URL, WATCH_AGENT_TOKEN, WATCH_RING; pass a JSON file or departure, wind, decision, showers');
const card=examples[['departure','wind','decision','showers'].indexOf(arg)]||JSON.parse(await readFile(arg,'utf8'));
const res=await fetch(origin+'/api/watch/publish',{redirect:'error',method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({...card,ring})});
if(!res.ok)throw Error('Publish failed: '+res.status);
console.log(await res.json());
