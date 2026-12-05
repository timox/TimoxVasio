-- Run from examples/renoise-sc-fx with Lua 5.1+.
local files, timers = {}, {}
local menu, unload, last_error, version, views
local tool = { bundle_path = [[C:\FX Tools\]], tool_will_unload_observable = {
  add_notifier=function(_, callback) unload = callback end } }
function tool:add_menu_entry(entry) menu = entry end
function tool:add_timer(fn) timers[fn] = true end
function tool:remove_timer(fn) timers[fn] = nil end
local app = { show_custom_dialog=function() return { visible=true } end,
  show_error=function(_, msg) last_error=msg end }
renoise = {
  tool=function() return tool end, app=function() return app end,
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
menu.invoke()
local launches, closed = 0, false
io.popen = function(cmd)
  if cmd:find("--version", 1, true) then
    return {read=function() return version end, close=function() end}
  end
  assert(cmd:find([["C:\FX Tools\supervisor.mjs"]], 1, true))
  assert(cmd:find("3 3 52525", 1, true))
  launches = launches + 1
  return {close=function() closed=true end}
end
os.tmpname = function() return "mock" end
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
assert(launches == 1 and files["mock.scfx/edit-1.scd"] and not views.start.active)
files["mock.scfx/status"] = "Running"
local tick = next(timers)
tick()
assert(views.apply.active)
views.code.text = "{ |input| input.reverse }"
views.apply.notifier()
assert(files["mock.scfx/edit-2.scd"] == views.code.text)
unload()
assert(files["mock.scfx/stop"] == "")
files["mock.scfx/done"] = "Stopped."
tick()
assert(closed and views.start.active and not next(timers))
print("Renoise Lua menu, missing Node, start, edit, unload and stop passed")
