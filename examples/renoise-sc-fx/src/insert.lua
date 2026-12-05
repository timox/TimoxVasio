local M = {}
local native = "Audio/Effects/Native/"
local send_path, hydra_path, line_path = native .. "#Send", native .. "*Hydra", native .. "#Line Input"

local function tag(id, role)
  return ("SC FX #%d %s"):format(id, role)
end

local function pair_label(label)
  local s = (label or ""):lower():gsub("timoxvasio%s*", ""):gsub("output%s*", "out ")
  -- Match the complete label. A send/group track may also contain channel numbers.
  local l,r = s:match("^out%s*(%d+)%s*[&%+/:%-]%s*out%s*(%d+)%s*$")
  if not l then l,r = s:match("^out%s*(%d+)%s*[&%+/:%-]%s*(%d+)%s*$") end
  l,r = tonumber(l),tonumber(r)
  if l and l % 2 == 1 and r == l+1 then return l end
end

local function pair(n)
  return type(n) == "number" and n >= 1 and n <= 255 and n % 2 == 1
end

local function value(xml, field)
  return xml:match("<" .. field .. ">%s*([^<>]-)%s*</" .. field .. ">")
end

local function device_preset(kind, body)
  return ('<?xml version="1.0" encoding="UTF-8"?><FilterDevicePreset doc_version="13"><DeviceSlot type="%s">'):format(kind)
     .. "<IsActive><Value>0.0</Value></IsActive>" .. body .. "</DeviceSlot></FilterDevicePreset>"
end

local function find(song,id)
  local g = { devices={}, count=0 }
  local send_tag, return_tag = tag(id,"Send"), tag(id,"Return")
  local bus_pattern = "^" .. tag(id,"Bus") .. " (%d+)/(%d+)$"
  for ti,t in ipairs(song.tracks) do
    if t.type == renoise.Track.TRACK_TYPE_MASTER then g.master = ti end
    local declared_out, declared_in = t.name:match(bus_pattern)
    if declared_out and t.type == renoise.Track.TRACK_TYPE_SEND then
      g.count = g.count+1
      g.bus, g.bus_index = t, ti
      g.declared_out, g.declared_in = tonumber(declared_out), tonumber(declared_in)
    end
    for i,d in ipairs(t.devices) do
      local is_send = d.device_path == send_path and d.display_name == send_tag
      if is_send or (d.device_path == line_path and d.display_name == return_tag) then
        g.count = g.count+1
        g.devices[#g.devices+1] = d
        if is_send then
          g.send, g.track, g.track_index, g.index = d,t,ti,i
        else
          g.line, g.line_track, g.line_index = d,ti,i
        end
      end
    end
  end
  if g.count ~= 3 or not (g.bus and g.send and g.line and g.master) then return g end
  local hydra = g.track.devices[g.index+1]
  if not hydra or hydra.device_path ~= hydra_path or
     g.line_track ~= g.track_index or g.line_index ~= g.index+2 then return g end
  g.hydra = hydra
  local send_xml, line_xml = g.send.active_preset_data, g.line.active_preset_data
  local receiver = tonumber(send_xml:match("<DestSendTrack>%s*<Value>([^<]+)</Value>"))
  local input = tonumber(value(line_xml,"InputChannel"))
  if receiver ~= g.bus_index - g.master - 1 or value(send_xml,"MuteSource") ~= "true" or
     value(line_xml,"InputChannelMode") ~= "L+R" or not input then return g end
  local out, ret = pair_label(g.bus.output_routing), input*2+1
  if pair(out) and pair(ret) and out == g.declared_out and ret == g.declared_in then g.out, g.ret = out, ret end
  return g
end

function M.channels(song,id)
  local g = find(song,id)
  if g.count == 0 then return nil end
  assert(g.out, "Incomplete, duplicated or repatched SC FX insert #" .. id)
  return g.out, g.ret
end

function M.mix(song,id)
  local g = find(song,id)
  if g.out then return g.hydra.parameters[1] end
end

function M.selected(song)
  local t = song.selected_track
  local i = song.selected_device_index
  if not t or not i or not t.devices[i] then return nil end
  local d = t.devices[i]
  if d.device_path == hydra_path then
    if i < 2 then return nil end
    d = t.devices[i-1]
  end
  local id
  if d.device_path == send_path then id = d.display_name:match("^SC FX #(%d+) Send$")
  elseif d.device_path == line_path then id = d.display_name:match("^SC FX #(%d+) Return$") end
  if id then
    id = tonumber(id)
    local g = find(song,id)
    if g.out and g.track_index == song.selected_track_index then return id end
  end
end

function M.sync(song,id,ready)
  local g = find(song,id)
  if not (ready and g.out and g.hydra.is_active) then
    for _,d in ipairs(g.devices) do if d.is_active then d.is_active = false end end
    return false
  end
  if not g.send.is_active then g.send.is_active = true end
  if not g.line.is_active then g.line.is_active = true end
  return true
end

function M.bypass_all(song)
  for _,t in ipairs(song.tracks) do
    for _,d in ipairs(t.devices) do
      if d.is_active and ((d.device_path == send_path and d.display_name:match("^SC FX #%d+ Send$")) or
          (d.device_path == line_path and d.display_name:match("^SC FX #%d+ Return$"))) then
        d.is_active = false
      end
    end
  end
end

function M.attach(song,id,name,out_first,in_first)
  assert(type(id) == "number" and id >= 1 and id == math.floor(id), "Invalid SC FX preset ID")
  assert(pair(out_first) and pair(in_first), "Expected odd first channels of stereo pairs")
  local group = find(song,id)
  if group.out == out_first and group.ret == in_first and group.track_index == song.selected_track_index then
    song.selected_device_index = group.index+1
    return id
  end
  assert(group.count == 0, "SC FX insert already present or incomplete")
  local source, ti, di = song.selected_track, song.selected_track_index, song.selected_device_index
  assert(source and group.master, "Select a track DSP chain")
  local available = {}
  for _,p in ipairs(source.available_devices) do available[p] = true end
  assert(available[send_path] and available[line_path] and available[hydra_path], "Selected track cannot host the SC FX insert")
  for _,t in ipairs(song.tracks) do
    assert(pair_label(t.output_routing) ~= out_first, "Send output pair already assigned to a track")
    for _,d in ipairs(t.devices) do
      if d.device_path == line_path and (d.is_active or d.display_name:match("^SC FX #%d+ Return$")) then
        assert(tonumber(value(d.active_preset_data,"InputChannel")) ~= (in_first-1)/2, "Return input pair already assigned")
      end
    end
  end
  local bus, added = nil, 0
  local bus_index = #song.tracks+1
  local pos = (di and di > 0) and di+1 or #source.devices+1
  local selected_id = M.selected(song)
  if selected_id then pos = find(song,selected_id).index+3 end
  local function add(p)
    local d = source:insert_device_at(p,pos+added)
    added = added+1
    d.is_active = false
    return d
  end
  local ok,err = pcall(function()
    bus = song:insert_track_at(bus_index)
    assert(bus.type == renoise.Track.TRACK_TYPE_SEND, "Renoise did not create a send track")
    local route
    for _,label in ipairs(bus.available_output_routings) do
      if pair_label(label) == out_first then
        assert(not route, "Ambiguous output pair")
        route = label
      end
    end
    assert(route, ("Stereo OUT %d/%d unavailable"):format(out_first,out_first+1))
    bus.name, bus.output_routing = ("%s %d/%d"):format(tag(id,"Bus"),out_first,in_first), route
    assert(bus.output_routing == route, "Renoise rejected the send bus routing")
    local receiver = #song.tracks-group.master-1
    local send = add(send_path)
    send.active_preset_data = device_preset("SendDevice",
      "<SendAmount><Value>1.0</Value></SendAmount><SendPan><Value>0.5</Value></SendPan>"
      .. "<DestSendTrack><Value>" .. receiver .. "</Value></DestSendTrack><MuteSource>true</MuteSource><ApplyPostVolume>false</ApplyPostVolume>")
    send.is_active, send.is_maximized, send.display_name = false, false, tag(id,"Send")
    local hydra = add(hydra_path)
    local mix = assert(hydra.parameters[1], "Hydra Input parameter unavailable")
    mix.value, mix.show_in_mixer = mix.value_max, true
    hydra.display_name, hydra.is_maximized, hydra.is_active = "SC FX · " .. name, true, true
    local line = add(line_path)
    line.active_preset_data = device_preset("LineInDevice", ("<InputChannel>%d</InputChannel>"):format((in_first-1)/2)
      .. "<InputChannelMode>L+R</InputChannelMode><Panning><Value>0.5</Value></Panning><Volume><Value>1.0</Value></Volume>")
    line.is_active, line.is_maximized, line.display_name = false, false, tag(id,"Return")
    local out, ret = M.channels(song,id)
    assert(out == out_first and ret == in_first, "Renoise rejected the insert configuration")
    song.selected_track_index, song.selected_device_index = ti,pos+1
  end)
  if not ok then
    for k=added,1,-1 do source:delete_device_at(pos+k-1) end
    if bus then song:delete_track_at(bus_index) end
    song.selected_track_index = ti
    if di and di > 0 then song.selected_device_index = di end
    error(err,0)
  end
  return id
end
return M
