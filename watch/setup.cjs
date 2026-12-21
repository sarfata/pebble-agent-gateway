const fs=require("fs"),face=process.argv[2]==="face",base=process.env.WATCH_URL||"https://pebble-agent-gateway.fly.dev",demo=false;
if(base && !/^https:\/\/[a-z0-9.-]+$/.test(base))throw Error("Use an HTTPS origin");
fs.writeFileSync("package.json",JSON.stringify({name:face?"sarf-now":"sarf-reply",author:"Sarf",version:"0.6.0",private:true,pebble:{
displayName:face?"Sarf Now":"Sarf Reply",uuid:face?"17ac8b90-6b62-4d96-b7ff-3652af8d2091":"00552f7f-59a7-43b7-95cf-62a9f522fbb0",
sdkVersion:"3",enableMultiJS:true,targetPlatforms:["emery"],watchapp:{watchface:face},
messageKeys:{ID:0,TITLE:1,A:2,B:3,C:4,SCENE:5,END:6,PICK:7,VOICE:8,STATUS:9,STYLE:10,CONTEXT:11,WEATHER:12,COUNTDOWN:13,SYNC:14,NONCE:15},
capabilities:demo?[]:["configurable"],usesPermissions:demo?[]:[{name:"Internet",parameters:{domains:[new URL(base).hostname]},reason:"Fetch your current card and submit replies and messages.",required:true}],resources:{media:[]}}}));
fs.writeFileSync("src/c/config.h","#define FACE "+Number(face)+"\n#define DEMO "+Number(demo)+"\n");
fs.writeFileSync("src/pkjs/config.js","module.exports="+JSON.stringify({base,face})+";");
