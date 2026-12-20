import os,sys,runpy
from pathlib import Path
root=Path(__file__).resolve().parent/'dist'/'sim'
root.mkdir(exist_ok=True)
os.environ['TMPDIR']=str(root)
import pebble_tool.sdk.emulator as em
em.get_sdk_persist_dir=lambda *a,**kw:str(root)
import argparse,io,time,png
from PIL import Image
from pebble_tool.commands.base import PebbleCommand
from pebble_tool.commands.screenshot import ScreenshotCommand
from pebble_tool.commands.emucontrol import send_data_to_qemu
from libpebble2.communication.transports.qemu.protocol import QemuButton
p=argparse.ArgumentParser();ScreenshotCommand.add_parser(p.add_subparsers())
args=p.parse_args(['screenshot','--emulator','emery','--no-open'])
cmd=ScreenshotCommand();PebbleCommand.__call__(cmd,args)
def grab(name):
 data=cmd._grab_processed_image(args,show_progress=False);b=io.BytesIO();png.from_array(data,mode='RGBA;8').write(b)
 im=Image.open(io.BytesIO(b.getvalue())).convert('RGB');im.save('dist/'+name+'.png')
 return im.tobytes()
def press(key):
 send_data_to_qemu(cmd.pebble.transport,QemuButton(state=key));time.sleep(.09)
 send_data_to_qemu(cmd.pebble.transport,QemuButton(state=0));time.sleep(.45)
B=QemuButton.Button
one=grab('reply');press(B.Down);two=grab('down');assert one!=two
press(B.Up);assert one==grab('up')
press(B.Select);assert one!=grab('selected')
print('Navigation and feedback OK')
