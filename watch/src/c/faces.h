// Native scene renderers, sharing the canvas primitives in main.c.
static char style[8], context[23], weather[8];
static bool countdown;
#define RGB(n) GColorFromHEX(0x##n)
#define INK RGB(000000)
#define PAPER RGB(ffffff)

static void rect(GContext *c,int x,int y,int w,int h,GColor color){
  box(c,GRect(x,y,w,h),color,0);
}

// Measure at native resolution; never let a long line wrap into the artwork.
static void label(GContext *c,int y,int width,int level,GColor color,const char *s){
  static const int heights[]={18,23,30,34};
  while(level && graphics_text_layout_get_content_size(s,fonts_get_system_font(fonts[level]),
      GRect(0,0,600,40),GTextOverflowModeTrailingEllipsis,GTextAlignmentCenter).w>width) level--;
  int h=heights[level];
  text(c,GRect((200-width)/2,y-h/2-2,width,h),color,level,s);
}

// Original chunky grotesk. Each byte is one row of the positive ink mask.
static const uint8_t digits[][12]={
  {0x3c,0x7e,0xff,0xe7,0xe7,0xe7,0xe7,0xe7,0xe7,0xff,0x7e,0x3c},
  {0x1c,0x3c,0x7c,0xfc,0xdc,0x1c,0x1c,0x1c,0x1c,0x7f,0x7f,0x7f},
  {0x7c,0xfe,0xff,0xc7,0x07,0x0f,0x3e,0x7c,0xf0,0xff,0xff,0xff},
  {0xfe,0xff,0xff,0x07,0x0e,0x3c,0x3e,0x07,0x07,0xff,0xff,0xfe},
  {0x0e,0x1e,0x3e,0x6e,0xce,0xce,0xff,0xff,0xff,0x0e,0x0e,0x0e},
  {0xff,0xff,0xff,0xe0,0xfe,0xff,0xff,0x07,0x07,0xff,0xff,0xfe},
  {0x1e,0x3e,0x7c,0xe0,0xfe,0xff,0xff,0xe7,0xe7,0xe7,0x7e,0x3c},
  {0xff,0xff,0xff,0x07,0x0f,0x0e,0x1e,0x1c,0x3c,0x38,0x78,0x70},
  {0x3c,0x7e,0xe7,0xe7,0xe7,0x7e,0x7e,0xe7,0xe7,0xe7,0x7e,0x3c},
  {0x3c,0x7e,0xe7,0xe7,0xe7,0xff,0xff,0x7f,0x07,0x3e,0x7c,0x78}
};

static void print_time(GContext *c,const char *clock,int dy){
  // Registration offset, key plate, then the split-tone fill.
  static const int origins[]={5,46,87,108,149};
  for(int plate=0;plate<3;plate++){
    int pad=plate==2?0:4;
    for(int i=0;i<5;i++){
      for(int row=0;row<12;row++){
        int x=origins[i]+(11-row)+(plate==0?3:0);
        int y=61+dy+5*row+(plate==0?6:0);
        uint8_t mask=i==2?((row==3||row==4||row==8||row==9)?0xe0:0):digits[clock[i]-'0'][row];
        GColor fill=plate==0?RGB(aa0055):plate==1?INK:i==2?RGB(ffff00):row<8?PAPER:row<10?RGB(aaffff):RGB(55ffff);
        for(int k=0;k<8;){
          if(!(mask & (128>>k))){k++;continue;}
          int first=k++;
          while(k<8 && (mask & (128>>k)))k++;
          box(c,GRect(x+4*first-pad,y-pad,4*(k-first)+2*pad,5+2*pad),fill,pad);
        }
      }
    }
  }
}

static void comic(GContext *c,const char *clock,const char *title,const char *detail,const char *footer){
  rect(c,0,0,200,228,RGB(ff5555));
  graphics_context_set_fill_color(c,RGB(aa0055));
  for(int y=0;y<232;y+=6)
    for(int x=(y%12)?4:0;x<200;x+=8)
      graphics_fill_circle(c,GPoint(x,y),x<35||x>165?2:1);

  GPoint burst[]={{-8,52},{45,60},{19,14},{73,53},{78,11},{97,44},{148,4},
    {137,53},{196,24},{172,65},{222,59},{174,99},{217,142},{155,122},
    {176,175},{125,132},{100,180},{85,134},{33,175},{56,126},{-12,149},{25,99}};
  GPathInfo info={ARRAY_LENGTH(burst),burst};
  GPath *path=gpath_create(&info);
  if(path){
    graphics_context_set_fill_color(c,RGB(ffcc00));
    gpath_draw_filled(c,path);
    gpath_destroy(path);
  }
  if(!detail){
    print_time(c,clock,2);
    box(c,GRect(46,164,116,43),INK,12);
    box(c,GRect(42,159,116,43),INK,12);
    box(c,GRect(46,163,108,35),PAPER,9);
    label(c,180,102,2,INK,title);
    if(*footer){
      rect(c,0,208,200,20,INK);
      label(c,217,198,0,PAPER,footer);
    }
    return;
  }
  box(c,GRect(5,7,190,37),INK,6);
  label(c,25,182,2,PAPER,title);
  print_time(c,clock,0);

  // Speech balloon and tail.
  box(c,GRect(9,155,186,69),INK,12);
  box(c,GRect(5,150,186,69),INK,12);
  box(c,GRect(9,154,178,61),PAPER,9);
  for(int i=0;i<18;i++){
    rect(c,32+i/2,136+i,3+i,1,INK);
    if(i>=7)rect(c,36+i/2,136+i,i-6,1,PAPER);
  }
  label(c,170,167,3,INK,detail);
  label(c,199,167,1,RGB(aa0055),footer);
}

#define DEEP RGB(000055)
static void sailboat(GContext *c){
  rect(c,49,105,2,52,DEEP);
  rect(c,40,106,9,3,RGB(ff0055));
  for(int i=0;i<22;i++){
    rect(c,47-i,109+2*i,i+1,2,i%10==7?RGB(aaffff):PAPER);
    if(i>4)rect(c,53,109+2*i,i-4,2,i<13?RGB(ff5555):RGB(ffaa00));
  }
  rect(c,23,155,52,3,PAPER);
  rect(c,26,158,46,4,DEEP);
  rect(c,30,162,38,2,DEEP);
  rect(c,15,164,52,2,PAPER);
  for(int i=0;i<6;i++)rect(c,36+i%3*4,168+i*3,25-3*i,1,RGB(55aaaa));
}

static void lighthouse(GContext *c){
  for(int x=130;x<200;x+=2){
    int y=143-(x-130)/3+(x*13%5);
    rect(c,x,y,2,152-y,DEEP);
    rect(c,x,y,2,4,RGB(005555));
  }
  for(int i=0;i<18;i++){
    int x=163-i/6;
    rect(c,x,96+i*2,10+i/6*2,2,(i/5)%2?RGB(ff5555):PAPER);
    rect(c,171+i/6,96+i*2,3,2,(i/5)%2?RGB(aa0055):RGB(aaaaff));
  }
  rect(c,166,122,4,9,DEEP);
  rect(c,159,93,18,4,DEEP);
  rect(c,162,84,12,10,DEEP);
  rect(c,164,86,8,6,RGB(ffff55));
  for(int i=0;i<4;i++)rect(c,166-2*i,77+i*2,4+i*4,2,DEEP);
  rect(c,167,72,2,6,DEEP);
}

static void coast(GContext *c,int hour,const char *clock,const char *title,const char *detail,const char *footer,const char *conditions){
  bool night=hour<6||hour>=20,low=hour<8||hour>=17;
  bool rain=!strcmp(conditions,"rain"),grey=rain||!strcmp(conditions,"cloudy");
  GColor sky=night?DEEP:grey?RGB(555555):low?RGB(5500aa):RGB(0055aa);
  GColor mid=night?RGB(0000aa):grey?RGB(5555aa):low?RGB(aa55aa):RGB(00aaff);
  GColor rim=night?RGB(5555aa):grey?RGB(aaaaaa):low?RGB(ff5555):RGB(55ffff);
  GColor light=night||grey?RGB(aaffff):RGB(ffff55);
  GColor sea=night?DEEP:grey?RGB(005555):low?RGB(5555aa):RGB(00aaaa);
  rect(c,0,0,200,228,DEEP);
  rect(c,0,0,200,67,sky);
  rect(c,0,67,200,21,mid);
  rect(c,0,88,200,45,rim);
  rect(c,0,109,200,23,night||grey?RGB(aaaaff):low?RGB(ffaa55):RGB(aaffff));
  if(night&&!grey)for(int i=0;i<18;i++){
    int x=i*17%36,y=24+i*37%59;
    rect(c,i%2?x:197-x,y,2,2,PAPER);
  }

  // Stepped disk, cloud banks and two ranges of headlands.
  int sun=low&&!night?110:97;
  for(int i=-9;i<=9;i++){
    int r=18-i*i/7;
    rect(c,112-r,sun+2*i,2*r,2,light);
  }
  if(!detail && night){
    graphics_context_set_fill_color(c,mid);
    graphics_fill_circle(c,GPoint(119,91),14);
  }
  for(int i=0;i<(grey?7:3);i++){
    int x=i*73%230-24,y=76+i*17%31;
    if(!detail && i==1)x-=18;
    GColor cloud=grey?RGB(aaaaaa):night?mid:low?RGB(ffaaaa):PAPER;
    rect(c,x,y,50,4,cloud);
    rect(c,x+14,y-4,25,4,cloud);
    rect(c,x+21,y-8,11,4,cloud);
    rect(c,x+18,y+6,39,2,cloud);
  }
  for(int x=0;x<200;x+=2){
    int h=abs(110-x)/6+abs(x%48-24)/3+x/6%2;
    rect(c,x,132-h,2,h+2,night?RGB(0000aa):low?RGB(aa55aa):RGB(5555aa));
    h=abs(110-x)/4-5+x/8%4;
    if(h>0)rect(c,x,134-h,2,h,night?DEEP:RGB(005555));
  }
  if(rain){
    for(int i=0;i<42;i++){
      int x=i*63%200,y=67+i*23%58;
      rect(c,x,y,1,3,PAPER);rect(c,x-1,y+3,1,2,PAPER);
    }
  }else{
    for(int i=0;i<3;i++){
      int x=50+13*i,y=i==1?80:87+i*2;
      rect(c,x,y,4,2,DEEP);rect(c,x+4,y+2,3,2,DEEP);rect(c,x+7,y,4,2,DEEP);
    }
  }
  rect(c,0,134,200,49,sea);
  rect(c,0,158,200,25,night?DEEP:RGB(0055aa));
  for(int i=0;i<80;i++)
    rect(c,i*83%200,135+i*17%47,3+i%10,1+i%2,i%4?sea:rim);
  for(int i=0;i<16;i++){
    int w=26-i+(i*5%9);
    rect(c,112-w/2+i*13%11-5,134+i*3,w,1+i%2,i%3?light:PAPER);
  }
  lighthouse(c);
  sailboat(c);
  if(!detail){
    text(c,GRect(0,-4,200,77),DEEP,5,clock);
    text(c,GRect(0,-7,200,77),PAPER,5,clock);
    int dy=*footer?0:4;
    text(c,GRect(1,184+dy,130,30),PAPER,2,title);
    label(c,218,198,0,light,footer);
    return;
  }
  label(c,12,194,1,PAPER,title);
  text(c,GRect(0,23,200,60),DEEP,4,clock);
  text(c,GRect(0,20,200,60),PAPER,4,clock);
  label(c,195,192,2,PAPER,detail);
  label(c,217,192,0,light,footer);
}

// A small enamel cell; use the watch service value, not a forecast.
static void power_mark(GContext *c,BatteryChargeState state,bool pop,bool alert){
  int x=pop?78:134,y=pop?19:alert?194:198;
  GColor bg=pop?INK:DEEP;
  GColor accent=state.is_charging?RGB(ffff00):state.charge_percent<=20?RGB(ff5555):RGB(55ffff);
  if(pop){
    box(c,GRect(x-7,y-6,58,27),INK,7);
    for(int i=0;i<3;i++){
      rect(c,x-26+i*3,y+i*7,11,3,INK);
      rect(c,x+59-i*3,y+i*7,11,3,INK);
    }
  }
  box(c,GRect(x,y,41,15),PAPER,3);
  rect(c,x+41,y+5,3,5,PAPER);
  rect(c,x+2,y+2,37,11,bg);
  int w=35*state.charge_percent/100;
  if(w)rect(c,x+3,y+3,w,9,accent);
  for(int i=1;i<5;i++)rect(c,x+3+i*7,y+3,1,9,bg);
  if(state.is_charging){
    rect(c,x+18,y+4,5,7,bg);
    rect(c,x+16,y+6,9,3,bg);
  }
}

static bool draw_face(GContext *c,const char *clock,struct tm *tm,const char *title,const char *mins){
  char footer[32];
  if(!style[0]||!context[0])return false;
  if(countdown)snprintf(footer,sizeof(footer),DEMO?"DEMO  /  IN %s MIN":"IN %s MIN",mins);
  else strftime(footer,sizeof(footer),DEMO?"DEMO  /  %a %d %b":"%a %d %b",tm);
  if(!strcmp(style,"comic"))comic(c,clock,title,context,footer);
  else if(!strcmp(style,"coast"))coast(c,tm->tm_hour,clock,title,context,footer,weather);
  else return false;
  return true;
}
