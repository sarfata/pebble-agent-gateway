import os,sys,runpy
from pathlib import Path
root=Path(__file__).resolve().parent/'dist'/'sim'
root.mkdir(exist_ok=True)
os.environ['TMPDIR']=str(root)
import pebble_tool.sdk.emulator as em
em.get_sdk_persist_dir=lambda *a,**kw:str(root)
runpy.run_path(str(Path(sys.executable).parent/'pebble'),run_name='__main__')
