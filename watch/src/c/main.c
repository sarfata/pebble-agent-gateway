#include <pebble.h>
#include "config.h"
static Window *win;
static Layer *canvas;
static char id[25], title[40], options[4][24], scene[2100], status[36];
static int pick, count;
static uint32_t until;
static bool sending,queued;
// Only this preference crosses launches. A prompt must be confirmed by /now.
enum { PREF_COMIC = 1 };
static bool prefer_comic;
static AppTimer *deadline,*expiry;
static DictationSession *mic;
static const char *fonts[]={FONT_KEY_GOTHIC_14_BOLD,FONT_KEY_GOTHIC_18_BOLD,FONT_KEY_GOTHIC_24_BOLD,FONT_KEY_GOTHIC_28_BOLD,FONT_KEY_BITHAM_42_BOLD,FONT_KEY_LECO_60_NUMBERS_AM_PM,FONT_KEY_LECO_36_BOLD_NUMBERS};
static void box(GContext *c,GRect r,GColor col,int radius){
 graphics_context_set_fill_color(c,col);graphics_fill_rect(c,r,radius,GCornersAll);
}
static void text(GContext *c,GRect r,GColor col,int f,const char *s){
 graphics_context_set_text_color(c,col);
 graphics_draw_text(c,s,fonts_get_system_font(fonts[f]),r,GTextOverflowModeTrailingEllipsis,GTextAlignmentCenter,NULL);
}
#include "faces.h"
static bool active(void){return id[0] && until>(uint32_t)time(NULL);}
static void draw(Layer *l,GContext *c){
 time_t t=time(NULL); char clock[12],mins[16];
 strftime(clock,sizeof(clock),clock_is_24h_style()?"%H:%M":"%I:%M",localtime(&t));
 box(c,layer_get_bounds(l),GColorBlack,0);
 if(FACE && !active()){
   struct tm *local=localtime(&t);
   BatteryChargeState battery=battery_state_service_peek();
   char date[28],power[28];
   strftime(date,sizeof(date),"%a, %b %d",local);
   snprintf(power,sizeof(power),"%s %u%%",battery.is_charging?"Charging":"Battery",(unsigned)battery.charge_percent);
   if(prefer_comic)comic(c,clock,date,power,status);
   else coast(c,local->tm_hour,clock,date,power,status,"");
   return;
 }
 if(queued){
   box(c,GRect(72,58,56,56),GColorCyan,28);
   graphics_context_set_stroke_width(c,6);
   graphics_context_set_stroke_color(c,GColorBlack);
   graphics_draw_line(c,GPoint(86,86),GPoint(96,96));
   graphics_draw_line(c,GPoint(96,96),GPoint(114,76));
   label(c,146,190,3,PAPER,"Queued");
   return;
 }
 if(!active()){
   text(c,GRect(0,46,200,82),GColorWhite,5,clock);
   text(c,GRect(0,139,200,40),GColorCyan,1,status[0]?status:"No pending reply");
   return;
 }
 if(FACE){
   snprintf(mins,sizeof(mins),"%lu",(unsigned long)(until-t+59)/60);
   if(draw_face(c,clock,localtime(&t),title,mins))return;
   char *p=scene;
   while(*p){
     char *end=strchr(p,'\n'); if(!end)break; *end=0;
     int a[7]={0}; bool ok=true;
     for(int j=0;j<7;j++){
       char *q=strchr(p,','); if(!q){ok=false;break;}
       a[j]=atoi(p);p=q+1;
     }
     if(ok && a[6]>=0 && a[6]<7 && a[1]>=0 && a[1]<200 && a[2]>=0 && a[2]<228 && a[3]>0 && a[3]<=200 && a[4]>0 && a[4]<=228){
       GRect r=GRect(a[1],a[2],a[3],a[4]);GColor col=GColorFromHEX(a[5]);
       if(a[0]==0)box(c,r,col,a[6]);
       else text(c,r,col,a[6],a[0]==2?clock:a[0]==3?mins:p);
     }
     *end='\n';p=end+1;
   }
 }else{
   text(c,GRect(6,4,188,56),GColorWhite,2,title);
   for(int j=0;j<count;j++){
     int y=65+j*33;
     if(j==pick)box(c,GRect(7,y,186,32),GColorCyan,5);
     text(c,GRect(9,y+3,182,27),j==pick?GColorBlack:GColorWhite,1,options[j]);
   }
   text(c,GRect(0,200,200,24),GColorYellow,0,status[0]?status:"Hold select to speak");
 }
}
static void refresh(void){layer_mark_dirty(canvas);}
static void set_status(const char *s){snprintf(status,sizeof(status),"%s",s);refresh();}
static void expired(void *ctx){expiry=NULL;refresh();}
static void timeout(void *ctx){
 deadline=NULL;
 set_status(sending?"Unconfirmed":"Offline");
 sending=false;
}
static void cancel_deadline(void){
 if(deadline)app_timer_cancel(deadline);
 deadline=NULL;
}
static void finish(void *ctx){window_stack_pop_all(true);}
static void battery_changed(BatteryChargeState state){refresh();}
static const char *field(DictionaryIterator *it,uint32_t k){
 Tuple *v=dict_find(it,k);return v && v->type==TUPLE_CSTRING?v->value->cstring:"";
}
static void receive(DictionaryIterator *it,void *ctx){
 if(queued)return;
 const char *result=field(it,MESSAGE_KEY_STATUS);
 if(*result){
   cancel_deadline();
   if(!FACE && sending && !strcmp(result,"Queued")){
     queued=true;
     id[0]=0;
     app_timer_register(1300,finish,NULL);
   }
   sending=false;
   if(FACE || !strcmp(result,"Replaced"))id[0]=0;
   set_status(result);return;
 }
 Tuple *expires=dict_find(it,MESSAGE_KEY_END);
 if(!expires)return;
 // An empty response can encode zero as a short integer.
 if(!*field(it,MESSAGE_KEY_ID)){
   cancel_deadline();
   if(expiry)app_timer_cancel(expiry);
   expiry=NULL;id[0]=0;until=0;set_status("");return;
 }
 if(expires->length!=4)return;
 cancel_deadline();
 until=expires->value->uint32;
 if(expiry)app_timer_cancel(expiry);
 uint32_t now=(uint32_t)time(NULL);
 expiry=until>now?app_timer_register((until-now)*1000,expired,NULL):NULL;
 snprintf(id,sizeof(id),"%s",field(it,MESSAGE_KEY_ID));
 snprintf(title,sizeof(title),"%s",field(it,MESSAGE_KEY_TITLE));
 snprintf(scene,sizeof(scene),"%s",field(it,MESSAGE_KEY_SCENE));
 if(FACE){
   snprintf(style,sizeof(style),"%s",field(it,MESSAGE_KEY_STYLE));
   snprintf(context,sizeof(context),"%s",field(it,MESSAGE_KEY_CONTEXT));
   snprintf(weather,sizeof(weather),"%s",field(it,MESSAGE_KEY_WEATHER));
   if(active() && context[0] && (!strcmp(style,"comic") || !strcmp(style,"coast"))){
     bool next=!strcmp(style,"comic");
     if(next!=prefer_comic){
       prefer_comic=next;
       persist_write_bool(PREF_COMIC,next);
     }
   }
   countdown=!strcmp(field(it,MESSAGE_KEY_COUNTDOWN),"yes");
 }
 count=pick=0;
 for(int i=0;i<3;i++){
   const char *v=field(it,MESSAGE_KEY_A+i);
   if(*v)snprintf(options[count++],sizeof(options[0]),"%s",v);
 }
 strcpy(options[count++],"Voice reply");
 sending=false;set_status("");
}
static void respond(const char *voice){
 if(sending||!active())return;
 if(DEMO){set_status("Demo only - not sent");return;}
 DictionaryIterator *out=NULL;
 if(app_message_outbox_begin(&out)!=APP_MSG_OK){set_status("Phone unavailable");return;}
 dict_write_cstring(out,MESSAGE_KEY_ID,id);
 if(voice)dict_write_cstring(out,MESSAGE_KEY_VOICE,voice);
 else dict_write_uint8(out,MESSAGE_KEY_PICK,pick);
 sending=app_message_outbox_send()==APP_MSG_OK;
 if(sending)deadline=app_timer_register(15000,timeout,NULL);
 set_status(sending?"Sending...":"Not sent");
}
static void dictated(DictationSession *s,DictationSessionStatus st,char *words,void *ctx){
 if(st==DictationSessionStatusSuccess && words && strlen(words)<=240)respond(words);
 else set_status("Try voice again");
}
static void speak(ClickRecognizerRef r,void *ctx){
 if(active()&&!sending && (!mic || dictation_session_start(mic)!=DictationSessionStatusSuccess))set_status("Voice unavailable");
}
static void click(ClickRecognizerRef r,void *ctx){
 if(!active()||sending)return;
 ButtonId b=click_recognizer_get_button_id(r);
 if(b==BUTTON_ID_SELECT){if(pick==count-1)speak(r,ctx);else respond(NULL);return;}
 pick=(pick+count+(b==BUTTON_ID_DOWN?1:-1))%count;
 set_status("");
}
static void clicks(void *ctx){
 for(int i=BUTTON_ID_UP;i<=BUTTON_ID_DOWN;i++)window_single_click_subscribe(i,click);
 window_long_click_subscribe(BUTTON_ID_SELECT,550,speak,NULL);
}
static void tick(struct tm *tm,TimeUnits changed){refresh();}
static void connection(bool connected){
 if(!connected){
   id[0]=0;
   cancel_deadline();
   set_status("Offline");
   return;
 }
 DictionaryIterator *out=NULL;
 if(app_message_outbox_begin(&out)==APP_MSG_OK){
   dict_write_uint8(out,MESSAGE_KEY_SYNC,1);
   app_message_outbox_send();
 }
}
static void failed(DictionaryIterator *it,AppMessageResult reason,void *ctx){if(!FACE){cancel_deadline();sending=false;set_status("Not sent");}}
int main(void){
 win=window_create();canvas=window_get_root_layer(win);
 window_set_background_color(win,GColorBlack);
 layer_set_update_proc(canvas,draw);
 if(!FACE){window_set_click_config_provider(win,clicks);mic=dictation_session_create(256,dictated,NULL);}
 if(FACE)prefer_comic=persist_exists(PREF_COMIC) && persist_read_bool(PREF_COMIC);
 else strcpy(status,"Connecting...");
 window_stack_push(win,false);
 app_message_register_inbox_received(receive);app_message_register_outbox_failed(failed);
 app_message_open(3000,512);
 tick_timer_service_subscribe(MINUTE_UNIT,tick);
 if(FACE)battery_state_service_subscribe(battery_changed);
 deadline=app_timer_register(15000,timeout,NULL);
 if(FACE){
   connection_service_subscribe((ConnectionHandlers){.pebble_app_connection_handler=connection});
   connection(connection_service_peek_pebble_app_connection());
 }
 app_event_loop();
 if(mic)dictation_session_destroy(mic);
 window_destroy(win);
}
