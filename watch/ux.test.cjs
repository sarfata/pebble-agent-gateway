const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {runInNewContext}=require('node:vm');

function phone(face){
 const events={},timers={},screens=[];
 let xhr;
 class Request {
  open(){}
  setRequestHeader(){}
  send(){xhr=this;}
 }
 runInNewContext(readFileSync(__dirname+'/src/pkjs/index.js','utf8'),{
  require:()=>({face,base:'https://relay.invalid'}),
  localStorage:{getItem:()=>'fixture'},XMLHttpRequest:Request,
  setTimeout:(fn,ms)=>timers[ms]=fn,setInterval:(fn,ms)=>timers[ms]=fn,
  Pebble:{addEventListener:(key,fn)=>events[key]=fn,sendAppMessage:s=>screens.push(s)}
 });
 events.ready();
 return {events,timers,screens,answer(status,data){
  xhr.status=status;xhr.responseText=JSON.stringify(data);xhr.onload();
 }};
}
test('Only explicit relay acceptance signals auto-exit',()=>{
 const p=phone(false);
 p.answer(200,null);
 for(const [code,queued,expected] of [[200,true,'Not queued'],[202,'false','Not queued'],[409,false,'Replaced'],[500,true,'Relay unavailable'],[202,true,'Queued']]){
  p.events.appmessage({payload:{ID:'fixture',PICK:0}});
  p.answer(code,{queued});
  assert.equal(p.screens.at(-1).STATUS,expected);
 }
});
test('Now checks again shortly after launch, then resumes normal polling',()=>{
 const p=phone(true);
 p.answer(200,null);
 assert.equal(p.screens[0].ID,'');
 p.timers[6000]();
 p.answer(200,{id:'fresh',title:'test',choices:['Yes'],scene:[],expires:123});
 assert.equal(p.screens[1].ID,'fresh');
 p.timers[120000]();
 p.answer(401,{});
 assert.equal(p.screens[2].STATUS,'Check pairing');
});
test('Native relaunch requests current state, never a cached prompt',()=>{
 const p=phone(true);
 const card={id:'live',title:'question',choices:['Yes'],scene:[],expires:2000000000,face:{style:'comic',context:'Test'}};
 p.answer(200,card);
 assert.equal(p.screens[0].STYLE,'comic');
 p.events.appmessage({payload:{SYNC:1}});
 p.answer(200,null);
 assert.equal(p.screens[1].ID,'');
 assert.equal(p.screens[1].END,0);
 p.events.appmessage({payload:{SYNC:1}});
 p.answer(401,{});
 assert.equal(p.screens[2].STATUS,'Check pairing');
});
