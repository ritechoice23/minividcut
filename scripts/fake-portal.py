# A stand-in for the part of a Wayland desktop that listens for keys, for the test in portal_keys.rs.
# It gives every key asked for, then presses the mark key and the stop key.
import sys
from gi.repository import Gio,GLib
X='''<node><interface name="org.freedesktop.portal.GlobalShortcuts">
<method name="CreateSession"><arg type="a{sv}" direction="in"/><arg type="o" direction="out"/></method>
<method name="BindShortcuts"><arg type="o" direction="in"/><arg type="a(sa{sv})" direction="in"/><arg type="s" direction="in"/><arg type="a{sv}" direction="in"/><arg type="o" direction="out"/></method>
<signal name="Activated"><arg type="o"/><arg type="s"/><arg type="t"/><arg type="a{sv}"/></signal>
<signal name="ShortcutsChanged"><arg type="o"/><arg type="a(sa{sv})"/></signal>
<property name="version" type="u" access="read"/></interface></node>'''
V=GLib.Variant; P='/org/freedesktop/portal/desktop'
def call(c,snd,path,iface,m,args,inv):
    a=args.unpack(); opt=a[-1]; who=snd[1:].replace('.','_'); req=f'{P}/request/{who}/{opt["handle_token"]}'
    inv.return_value(V('(o)',(req,)))
    if m=='CreateSession': res={'session_handle':V('s',f'{P}/session/{who}/{opt["session_handle_token"]}')}
    else:
        ses=a[0]; res={'shortcuts':V('a(sa{sv})',[(i,{'description':V('s',d['description']),'trigger_description':V('s',d['preferred_trigger'])}) for i,d in a[1]])}
        def press(i): c.emit_signal(None,P,iface,'Activated',V('(osta{sv})',(ses,i,1,{})))
        GLib.timeout_add(500,lambda:press('mark-moment')); GLib.timeout_add(700,lambda:press('stop-recording'))
    GLib.timeout_add(50,lambda:c.emit_signal(None,req,'org.freedesktop.portal.Request','Response',V('(ua{sv})',(0,res))) and False)
c=Gio.bus_get_sync(Gio.BusType.SESSION)
c.register_object(P,Gio.DBusNodeInfo.new_for_xml(X).interfaces[0],call,lambda *a:V('u',1),None)
Gio.bus_own_name_on_connection(c,'org.freedesktop.portal.Desktop',0,None,None)
GLib.timeout_add_seconds(45,sys.exit); GLib.MainLoop().run()
