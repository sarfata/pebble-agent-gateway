var white='ffffff',black='000000',aqua='00ffff',navy='000055',gold='ffcc00';
function box(x,y,w,h,c){return ['box',x,y,w,h,c,0,''];}
function txt(y,f,c,str){return ['text',0,y,200,36,c,f,str];}
function time(y,f,c){return ['clock',0,y,200,72,c,f,''];}
module.exports=[
 {title:'Leave for the station?',face:{style:'comic',context:'Gare de Lyon',countdown:true},choices:['On my way','Later','Show route'],ttl:1080,scene:[
 box(0,0,200,228,gold),txt(4,1,black,'DEMO   /   DEPARTURE'),time(26,6,black),
 box(10,76,180,141,black),txt(80,1,gold,'LEAVE IN'),
 ['minutes',0,96,200,72,white,5,''],txt(158,1,gold,'MINUTES'),txt(180,2,white,'Gare de Lyon')]},
 {title:'Coastal forecast',face:{style:'coast',context:'NW 16 kt / G22'},choices:['More detail','Next hour','Dismiss'],ttl:3600,scene:[
 box(0,0,200,228,navy),txt(4,1,aqua,'DEMO    /    BAY WIND'),time(25,5,white),
 box(14,103,172,2,aqua),txt(110,3,white,'NW   16 kt'),
 box(14,150,32,10,aqua),box(49,150,32,10,aqua),box(84,150,32,10,aqua),box(119,150,32,10,gold),box(154,150,32,10,'5555aa'),
 txt(164,2,aqua,'Gusts   22 kt'),txt(198,0,white,'ILLUSTRATIVE ONLY')]},
 {title:'Review the draft?',face:{style:'comic',context:'Open Sarf Reply'},choices:['Show summary','Later today','Dismiss'],ttl:1800,scene:[
 box(0,0,200,228,black),time(5,6,white),box(0,54,200,125,'550055'),txt(61,1,'ffaaff','DEMO   /   DECISION'),
 txt(90,3,white,'Review the'),txt(121,3,white,'draft?'),txt(187,1,aqua,'Open Sarf Reply')]},
 {title:'Showers in the bay',choices:['Radar','Dismiss'],ttl:900,face:{style:'coast',weather:'rain',context:'SW 8 kt',countdown:true},
 scene:[box(0,0,200,228,navy),time(20,5,white),txt(110,2,aqua,'Showers in the bay'),txt(150,3,white,'SW 8 kt')]}
];
