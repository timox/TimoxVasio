-- Run from examples/renoise-sc-fx with Lua 5.1+.
local files, timers = {}, {}
local menu, unload, last_error, version, views
local tool = { bundle_path = [[C:\FX Tools\]], tool_will_unload_observable = {
  add_notifier=function(_, callback) unload = callback end } }
function tool:add_menu_entry(entry) menu = entry end
function tool:add_timer(fn) timers[fn] = true end
function tool:remove_timer(fn) timers[fn] = nil end
function tool:has_timer(fn) return timers[fn] ~= nil end
local events, song = {}, {}
for _,k in ipairs({"app_new_document","app_release_document","tool_finished_loading"}) do
  tool[k .. "_observable"] = {add_notifier=function(_,fn) events[k]=fn end}
end
local app = { show_custom_dialog=function() return { visible=true } end,
  show_error=function(_, msg) last_error=msg end }
renoise = {
  song=function() return song end, tool=function() return tool end, app=function() return app end,
  Document={ create=function() return function(values)
    for k,v in pairs(values) do values[k] = {value=v} end
    return values
  end end },
  ViewBuilder=function()
    views = {}
    return setmetatable({ views=views }, { __index=function()
      return function(_, properties)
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
  if cmd:find("--version", 1, true) then
    return {read=function() return version end, close=function() end}
  end
  assert(cmd:find([["C:\FX Tools\supervisor.mjs"]], 1, true))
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
views.start.notifier()
assert(last_error and last_error:find("Node.js 22+", 1, true) and launches == 0)
version = "v22.1.0"
assert(views.send.value == 2 and views.ret.value == 1 and views.ret.items[2] == "3–4")
views.ret.value = 2
views.start.notifier()
assert(launches == 1 and files["mock1.scfx/edit-1.scd"] and not views.start.active)
files["mock1.scfx/status"] = "Running"
local tick = next(timers)
tick()
assert(views.apply.active)
views.code.text = "{ |input| input.reverse }"
views.apply.notifier()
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
assert(views.name.text=="Reverb" and views.notes.text=="Delay\n100% wet\tL/R")
assert(views.code.text==saved_code and views.ret.value==3 and views.port.value==52525)
assert(launches==1)
views.auto.notifier(true)
assert(song.tool_data:match("\n1,2$"))
local saved=song.tool_data
views.start.notifier()
assert(launches==2)
events.app_release_document()
assert(files["mock1.scfx/stop"]=="" and files["mock3.scfx/stop"]=="")
song={tool_data=saved}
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
song={}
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
unload()
print("Multiple SC servers, song autostart, library and notes round trip passed")
