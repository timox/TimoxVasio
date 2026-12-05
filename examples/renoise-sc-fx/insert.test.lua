-- From examples/renoise-sc-fx: lua insert.test.lua
local insert = dofile("src/insert.lua")
local native = "Audio/Effects/Native/"
local send,hydra,line = native.."#Send",native.."*Hydra",native.."#Line Input"
renoise = {Track={TRACK_TYPE_MASTER=2,TRACK_TYPE_SEND=3}}

local function device(path, fixture)
  return setmetatable({device_path=path, display_name=path, parameters={{value_max=1,value=0}},
    is_active=true}, {
    __index=function(self,key)
      if key == "active_preset_data" then return rawget(self,"xml") or "" end
    end,
    __newindex=function(self,key,val)
      if key == "active_preset_data" then
        if fixture.clamp_input then val=val:gsub("<InputChannel>%d+</InputChannel>", "<InputChannel>0</InputChannel>") end
        rawset(self,"xml",val)
      else rawset(self,key,val) end
    end
  })
end

local function song()
  local s = {selected_track_index=1,selected_device_index=1}
  local function track(kind,name,output)
    local t = {name=name,type=kind,output_routing=output, available_output_routings={
      "Master","Out 1 & 2","TimoxVasio Out 3 & TimoxVasio Out 4","Out 5/6"},
      available_devices={send,hydra,line}, devices={device("Mixer",s)}}
    function t:insert_device_at(p,i)
      assert(p~=s.fail_path,"Insert failed in host")
      local d=device(p,s)
      table.insert(self.devices,i,d)
      return d
    end
    function t:delete_device_at(i) table.remove(self.devices,i) end
    return t
  end
  s.tracks={track(1,"Source","Master"),track(2,"Master","Out 1 & 2"),track(3,"Unrelated send","Master")}
  s.selected_track=s.tracks[1]
  function s:insert_track_at(i)
    assert(i==#self.tracks+1)
    local t=track(3,"S02","Master")
    table.insert(self.tracks,i,t)
    return t
  end
  function s:delete_track_at(i) table.remove(self.tracks,i) end
  return s
end

local s=song()
assert(insert.channels(s,4)==nil and insert.mix(s,4)==nil)
assert(insert.attach(s,4,"Echo",3,3)==4)
local t=s.tracks[1]
local a,h,b=t.devices[2],t.devices[3],t.devices[4]
assert(a.device_path==send and h.device_path==hydra and b.device_path==line)
assert(not a.is_active and not b.is_active and h.is_active and h.display_name=="SC FX · Echo")
assert(a.xml:find("<MuteSource>true</MuteSource>",1,true))
assert(a.xml:find("<DestSendTrack><Value>1</Value>",1,true))
assert(b.xml:find("<InputChannel>1</InputChannel>",1,true))
assert(s.tracks[4].output_routing=="TimoxVasio Out 3 & TimoxVasio Out 4")
local o,i=insert.channels(s,4); assert(o==3 and i==3)
local mix=insert.mix(s,4)
assert(mix==h.parameters[1] and mix.show_in_mixer and mix.value==1)
for slot=2,4 do s.selected_device_index=slot; assert(insert.selected(s)==4) end
s.selected_device_index=1; assert(not insert.selected(s))
assert(insert.attach(s,4,"Echo",3,3)==4 and #s.tracks==4 and #t.devices==4)
assert(s.selected_device_index==3)
-- The host can return a fresh wrapper for the same native object on each access.
local function no_equality() error("unknown property or function '__eq'") end
local function track_view(track)
  return setmetatable({}, {__eq=no_equality,__index=function(_,key)
    if key~="devices" then return track[key] end
    local devices={}
    for j,d in ipairs(track.devices) do
      devices[j]=setmetatable({}, {__eq=no_equality,__index=d})
    end
    return devices
  end})
end
local wrapped={tracks={},selected_track=track_view(t),selected_track_index=1,selected_device_index=3}
for j,track in ipairs(s.tracks) do wrapped.tracks[j]=track_view(track) end
assert(insert.selected(wrapped)==4 and insert.channels(wrapped,4)==3)

assert(insert.sync(s,4,true) and a.is_active and b.is_active)
h.is_active=false
assert(not insert.sync(s,4,true) and not a.is_active and not b.is_active)
h.is_active=true
assert(not insert.sync(s,4,false) and h.is_active)

-- A second insert selected on the first Hydra lands after the whole first group.
s.selected_device_index=3
assert(insert.attach(s,5,"Verb",5,5)==5 and #t.devices==7)
assert(insert.sync(s,4,true) and insert.sync(s,5,true) and insert.selected(s)==5)
local unrelated=t:insert_device_at(send,8)
insert.bypass_all(s)
assert(not a.is_active and not b.is_active and not t.devices[5].is_active and not t.devices[7].is_active)
assert(unrelated.is_active and h.is_active)

s.tracks[4].output_routing="Out 5/6"
assert(not insert.sync(s,4,true) and not pcall(insert.channels,s,4))
s.tracks[4].output_routing="TimoxVasio Out 3 & TimoxVasio Out 4"
local old=b.xml
b.xml=old:gsub("<InputChannel>1</InputChannel>","<InputChannel>2</InputChannel>")
assert(not insert.sync(s,4,true) and not pcall(insert.channels,s,4))
b.xml=old
assert(insert.sync(s,4,true))
local copy=t:insert_device_at(line,9)
copy.display_name=b.display_name
assert(not insert.sync(s,4,true) and not copy.is_active and not a.is_active and not b.is_active)
assert(not pcall(insert.channels,s,4))

for _,kind in ipairs({"missing pair","occupied pair","insert rejected","clamped input"}) do
  local fresh=song()
  if kind=="missing pair" then o=7 else o=3 end
  if kind=="occupied pair" then fresh.tracks[3].output_routing="Out 3/4" end
  if kind=="insert rejected" then fresh.fail_path=line end
  if kind=="clamped input" then fresh.clamp_input=true end
  assert(not pcall(insert.attach,fresh,1,"Echo",o,3),kind)
  assert(#fresh.tracks==3 and #fresh.selected_track.devices==1,kind)
  assert(fresh.selected_track_index==1 and fresh.selected_device_index==1,kind)
end
print("Series insert topology, selection, mix, bypass, duplicate detection and rollback passed")
