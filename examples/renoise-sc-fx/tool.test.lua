-- Run from examples/renoise-sc-fx with Lua 5.1+.
package.path="src/?.lua;" .. package.path
local files, timers = {}, {}
local menu, device_menu, unload, last_error, views
local tool = { bundle_path = [[C:\FX Tools\]], tool_will_unload_observable = {
  add_notifier=function(_, callback) unload = callback end } }
function tool:add_menu_entry(entry)
  if entry.name:match("^DSP Device:") then device_menu=entry else menu=entry end
end
function tool:add_timer(fn,ms) timers[fn] = ms end
function tool:remove_timer(fn) timers[fn] = nil end
function tool:has_timer(fn) return timers[fn] ~= nil end
local events, song = {}, {tracks={}}
for _,k in ipairs({"app_new_document","app_release_document","tool_finished_loading"}) do
  tool[k .. "_observable"] = {add_notifier=function(_,fn) events[k]=fn end}
end
local window, choices
local app = { show_custom_dialog=function() window={visible=true,show=function() end}; return window end,
  show_menu=function(_,parent,entries,anchor)
    assert(parent==window and anchor==views.load); choices=entries
  end,
  show_error=function(_, msg) last_error=msg end }
renoise = {
  song=function() return song end, tool=function() return tool end, app=function() return app end,
  Document={ create=function() return function(values)
    for k,v in pairs(values) do values[k] = {value=v} end
    return values
  end end },
  ViewBuilder=function()
    views = {}
    return setmetatable({ views=views }, { __index=function(_,kind)
      return function(_, properties)
        if kind=="canvas" then properties.update=function() end end
        if properties.id then views[properties.id] = properties end
        return properties
      end
    end })
  end
}
dofile("src/main.lua")
events.app_new_document()
events.tool_finished_loading()
menu.invoke()
local launches, closed = 0, false
io.popen = function(cmd)
  assert(cmd:find([["C:\FX Tools\session.ps1" Launch]], 1, true))
  assert(cmd:find("3 3 52525 1",1,true) or cmd:find("3 5 52525 2",1,true))
  launches = launches + 1
  return {close=function() closed=true end}
end
local tmp=0
os.tmpname = function() tmp=tmp+1; return "mock" .. tmp end
os.mkdir = function() return true end
os.rename = function(a,b) files[b],files[a] = files[a],nil; return true end
io.open = function(name,mode)
  if mode == "rb" and not files[name] then return nil end
  return { close=function() return true end, read=function() return files[name] end,
    write=function(_, value) files[name] = value; return true end }
end
assert(views.send.value == 2 and views.ret.value == 1 and views.ret.items[2] == "3–4")
views.ret.value = 2
views.start.notifier()
assert(launches == 1 and files["mock1.scfx/edit-1.scd"] and not views.start.active)
files["mock1.scfx/status"] = "Running"
local tick
for callback,ms in pairs(timers) do if ms==500 then tick=callback end end
files["mock1.scfx/routing"]="1 0"
tick()
assert(views.apply.active)
local colors={}
local ctx={fill_rect=function(self) colors[#colors+1]=self.fill_color[1] end}
views.sendLeft.render(ctx); assert(colors[1]==88)
colors={}; views.retLeft.render(ctx); assert(colors[1]==108)
files["mock1.scfx/language-port"]="57771"
local sent=0
renoise.Socket={PROTOCOL_UDP=1,create_client=function(ip,port)
  assert(ip=="127.0.0.1" and port==57771)
  return {send=function(_,packet) assert(packet=="/timox/scfx/evaluate"); sent=sent+1 end,close=function() end}
end}
renoise.Osc={Message=function(address) return {to_binary_data=function() return address end} end}
views.code.text = "{ |input| input.reverse }"
views.apply.notifier()
assert(sent==1)
colors={}; views.oscRight.render(ctx); assert(colors[1]==241)
assert(files["mock1.scfx/edit-2.scd"] == views.code.text)
views.notes.text="Delay\n100% wet\tL/R"
views.name.text="Delay"
views.auto.notifier(true)
assert(song.tool_data:match("\n1$"))
views.ret.value=3
views.name.text="Reverb"
views.copy.notifier()
assert(views.preset.value==2 and views.auto.value==false)
local saved_code = views.code.text
views.name.text, views.notes.text, views.code.text = "draft", "draft", "draft"
views.ret.value, views.port.value = 6, 54321
views.preset.notifier(1)
views.preset.notifier(2)
assert(views.code.text=="draft")
views.load.notifier()
assert(choices[1].name=="Delay" and choices[2].name=="Reverb" and views.code.text=="draft")
choices[1].invoke()
assert(views.name.text=="Delay" and views.preset.value==1)
views.load.notifier()
choices[2].invoke()
assert(views.name.text=="Reverb" and views.notes.text=="Delay\n100% wet\tL/R")
assert(views.code.text==saved_code and views.ret.value==3 and views.port.value==52525)
assert(launches==1)
views.auto.notifier(true)
assert(song.tool_data:match("\n1,2$"))
local saved=song.tool_data
views.start.notifier()
assert(launches==2)
views.code.text,views.notes.text="live draft","session notes"
window.visible=false
files["mock3.scfx/status"]="Running"
tick()
menu.invoke()
assert(launches==2 and views.preset.value==2 and views.code.text=="live draft" and views.notes.text=="session notes")
assert(not views.start.active and views.apply.active and views.stop.active)
assert(not files["mock1.scfx/stop"] and not files["mock3.scfx/stop"])
events.app_release_document()
assert(files["mock1.scfx/stop"]=="" and files["mock3.scfx/stop"]=="")
song={tool_data=saved,tracks={}}
events.app_new_document()
tick()
assert(launches==2)
files["mock1.scfx/done"]="Stopped."
files["mock3.scfx/done"]="Stopped."
tick()
assert(launches==4 and closed)
views.auto.notifier(false)
assert(song.tool_data:match("\n1$"))
events.app_release_document()
song={tracks={}}
events.app_new_document()
files["mock4.scfx/done"]="Stopped."
files["mock5.scfx/done"]="Stopped."
tick()
assert(launches==4 and not next(timers))
local library,key=tool.preferences.library.value,tool.preferences.library_id.value
dofile("src/main.lua")
tool.preferences.library.value,tool.preferences.library_id.value=library,key
events.tool_finished_loading()
events.app_new_document()
menu.invoke()
assert(views.preset.items[2]=="Reverb" and views.notes.text=="Delay\n100% wet\tL/R")
assert(not views.auto.value)
local native = require("insert")
local attached, enabled, changed, wet
local param = {value=50,value_min=0,value_max=100,value_observable={
  has_notifier=function(_,fn) return changed==fn end,
  add_notifier=function(_,fn) changed=fn end,
  remove_notifier=function(_,fn) assert(fn==changed); changed=nil end}}
native.attach=function(s,i,name,out,ret)
  assert(s==song and i==1 and name=="Delay" and out==3 and ret==3)
  attached=i
end
native.channels=function(_,i) if i==attached then return 3,3 end end
native.selected=function() return attached end
native.sync=function(_,i,ready) if i==attached then enabled=ready end end
native.mix=function() return param end
renoise.Osc.Message=function(address,args)
  assert(address=="/timox/scfx/mix" and args[1].tag=="f")
  return {to_binary_data=function() return args[1].value end}
end
renoise.Socket.create_client=function() return {close=function() end,send=function(_,v) wet=v end} end
views.attach.notifier()
assert(attached==1 and not enabled and song.tool_data:match("^" .. key:gsub("(%W)","%%%1")))
views.preset.notifier(2)
device_menu.invoke()
assert(views.preset.value==1)
views.start.notifier()
local path="mock"..tmp..".scfx/"
files[path.."status"], files[path.."routing"],files[path.."language-port"]="Running","1 1","57771"
for callback,ms in pairs(timers) do if ms==500 then tick=callback end end
tick()
assert(enabled and wet==0.5)
param.value=25; changed()
assert(wet==0.25)
views.stop.notifier()
assert(not enabled and not changed)
unload()
print("Multiple SC servers, song autostart, library and notes round trip passed")
