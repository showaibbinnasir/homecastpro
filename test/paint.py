# Paints each test monitor its own colour, with something moving, so tests can tell them apart.
import time
from Xlib import display
d=display.Display();s=d.screen()
for x,c in((0,0x202020),(1920,0xff0000),(3840,0x00ff00)):
    w=s.root.create_window(x,0,1920 if x else 200,1080 if x else 200,0,s.root_depth,background_pixel=c,override_redirect=1);w.map()
m=s.root.create_window(2400,300,300,300,0,s.root_depth,background_pixel=0x0000ff,override_redirect=1);m.map();i=0
while 1:
    i+=12;m.configure(x=2100+i%1300);d.sync();time.sleep(.016)
