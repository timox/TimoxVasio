local tool = renoise.tool()
local vb, dialog
local prefs = renoise.Document.create("TimoxScFx") {
  send = 3, ret = 1, api_port = 52525, library = "", library_id = "",
  effect = "{ |input| DelayN.ar(input, 0.25, [0.12, 0.185]) * 0.7 }"
}
tool.preferences = prefs

local examples = [[// Alternatives: replace the active function with one line below, then click Évaluer le code.
// { |input| LPF.ar(input, 1800) }                       // Low-pass · 1.8 kHz
// { |input| (input * 3).tanh * 0.4 }                   // Saturation
// { |input| FreeVerb2.ar(input[0], input[1], 1, 0.8) }  // Stereo reverb · 100% wet]]

local advanced = [[// Modulation & space:
// { |input| input * SinOsc.kr(4, [0, pi]).range(0.25, 1) }  // Stereo tremolo · opposite L/R phase
// { |input| var env = Amplitude.kr(input, 0.01, 0.18); RLPF.ar(input, env.clip(0, 1).linexp(0, 1, 300, 3600), 0.35) }  // Envelope wah · attack 10 ms, release 180 ms
// { |input| var tap = SinOsc.kr([0.21, 0.27]).range(0.18, 0.19); LPF.ar(CombC.ar(input, 0.2, tap, 1.4), 3800) * 0.4 }  // Modulated stereo echo · 180–190 ms
// { |input| var octave = PitchShift.ar(HPF.ar(input, 200), 0.2, 2); var taps = AllpassC.ar(octave, 0.1, [0.061, 0.089], 1.2); FreeVerb2.ar(taps[0], taps[1], 1, 0.85, 0.5) * 0.5 }  // Shimmer · octave → diffusion → reverb]]

-- The song holds local preset references. Only the local library supplies executable SC.
local presets, drafts, armed, pending, runs, messages = {}, {}, {}, {}, {}, {}
local selected, updating, loaded, song_ready = 1, false, false, false
local last_dir = {}

local function escape(value)
  return (tostring(value):gsub("[%%%c]", function(ch) return ("%%%02X"):format(ch:byte()) end))
end

local function init_library()
  if #presets > 0 then return end
  for line in prefs.library.value:gmatch("[^\n]+") do
    local fields = {}
    for value in (line .. "\t"):gmatch("(.-)\t") do
      fields[#fields+1] = value:gsub("%%(%x%x)", function(n) return string.char(tonumber(n,16)) end)
    end
    assert(#fields == 6, "Invalid SC FX preset library.")
    presets[#presets+1] = {name=fields[1], code=fields[2], notes=fields[3],
      send=tonumber(fields[4]), ret=tonumber(fields[5]), port=tonumber(fields[6])}
  end
  if #presets == 0 then
    presets[1] = {name="FX 1", code=prefs.effect.value, notes="", send=prefs.send.value,
      ret=prefs.ret.value, port=prefs.api_port.value}
  end
end

local function store_library()
  local lines = {}
  for i,p in ipairs(presets) do
    lines[i] = table.concat({escape(p.name),escape(p.code),escape(p.notes),p.send,p.ret,p.port}, "\t")
  end
  prefs.library.value = table.concat(lines, "\n")
end

local function store_song()
  local song = renoise.song()
  if not song then return end
  local ids = {}
  for i=1,#presets do if armed[i] then ids[#ids+1] = tostring(i) end end
  if #ids == 0 and not song.tool_data then return end
  if prefs.library_id.value == "" then
    prefs.library_id.value = tostring(os.time()) .. "-" .. os.tmpname():match("[^/\\]+$")
  end
  song.tool_data = prefs.library_id.value .. "\n" .. table.concat(ids, ",")
end

local function write(run, name, data)
  local f = assert(io.open(run.dir .. "/" .. name, "wb"))
  assert(f:write(data or "")); assert(f:close())
end

local function read(run, name)
  local f = io.open(run.dir .. "/" .. name, "rb")
  if not f then return nil end
  local data = f:read("*a"); f:close()
  return data
end

local function on_error(fn)
  return function(...)
    local ok, err = pcall(fn, ...)
    if not ok then renoise.app():show_error(tostring(err)) end
  end
end

local function queue_edit(run, code)
  local serial = run.sequence + 1
  local name = "edit-" .. serial .. ".scd"
  write(run, name .. ".tmp", code)
  assert(os.rename(run.dir .. "/" .. name .. ".tmp", run.dir .. "/" .. name))
  run.sequence = serial
end

local function status()
  if not vb then return end
  local run = runs[selected]
  vb.views.status.text = messages[selected] or "Stopped."
  vb.views.start.active = not run
  vb.views.stop.active = run ~= nil and not run.stopping
  vb.views.apply.active = run ~= nil and run.running and not run.stopping or false
end

local function shell_path(p)
  assert(not p:find('[%%!"\r\n]'), "Unsupported shell character in the Windows path")
  return '"' .. p .. '"'
end

local function start(i, p)
  if runs[i] then return end
  for _,run in pairs(runs) do
    assert(run.port ~= p.port or run.ret ~= p.ret, "Return pair already used by another SC FX server.")
  end
  local probe = assert(io.popen("node.exe --version 2>nul", "r"))
  local major = tonumber((probe:read("*l") or ""):match("^v(%d+)"))
  probe:close()
  assert(major and major >= 22, "Node.js 22+ is required on PATH.")
  local run = {dir=os.tmpname() .. ".scfx", port=p.port, ret=p.ret, sequence=0, age=0}
  assert(os.mkdir(run.dir))
  queue_edit(run, p.code)
  local cmd = "node.exe " .. shell_path(tool.bundle_path .. "supervisor.mjs") .. " " ..
    shell_path(run.dir) .. (" %d %d %d %d 2>&1"):format(p.send,p.ret,p.port,i)
  run.pipe = assert(io.popen(cmd, "r"))
  runs[i], messages[i] = run, "Démarrage de SuperCollider…"
  last_dir[i] = run.dir
  status()
end

local function stop(i)
  pending[i] = nil
  local run = runs[i]
  if run and not run.stopping then
    write(run,"stop"); run.stopping = true; messages[i] = "Stopping..."; status()
  end
end

local function tick()
  local draining = false
  for i,run in pairs(runs) do
    local done = read(run,"done")
    local state = read(run,"status")
    run.age = run.age + 1
    if not done and not state and run.age >= 90 then
      write(run,"stop"); done = "Launcher unavailable. Check Node.js 22+ on PATH."
    end
    if done then
      run.pipe:close(); runs[i] = nil; messages[i] = done
      if armed[i] and not run.stopping then renoise.app():show_status(presets[i].name .. " · " .. done) end
    else
      draining = draining or run.stopping
      run.running = state and state:find("Running",1,true) == 1
      if not run.stopping then messages[i] = read(run,"error-" .. run.sequence) or state or messages[i] end
    end
  end
  if not draining then
    for i=1,#presets do
      if pending[i] then
        pending[i] = nil
        local ok,err = pcall(start,i,presets[i])
        if not ok then messages[i] = tostring(err); renoise.app():show_status(presets[i].name .. " · " .. tostring(err)) end
      end
    end
  end
  status()
  if not next(runs) and not next(pending) then tool:remove_timer(tick) end
end

local function monitor()
  if not tool:has_timer(tick) then tool:add_timer(tick,500) end
end

local function capture()
  local v = vb.views
  return {name=v.name.text,code=v.code.text,notes=v.notes.text,send=v.send.value*2-1,
    ret=v.ret.value*2-1,port=v.port.value}
end

local function present(i, load_saved)
  if load_saved then drafts[i] = nil end
  selected = i
  if not vb then return end
  updating = true
  local v,p = vb.views,drafts[i] or presets[i]
  local labels = {}
  for j,entry in ipairs(presets) do labels[j] = entry.name end
  v.preset.items = labels
  v.preset.value = i
  v.name.text, v.notes.text = p.name,p.notes
  v.code.text = p.code
  if not drafts[i] and not load_saved then
    if not p.code:find("// Alternatives:",1,true) then v.code.text = v.code.text .. "\n\n" .. examples end
    if not p.code:find("// Modulation & space:",1,true) then v.code.text = v.code.text .. "\n\n" .. advanced end
  end
  v.send.value,v.ret.value,v.port.value = math.ceil(p.send/2),math.ceil(p.ret/2),p.port
  v.auto.value = armed[i] == true
  updating = false
  status()
end

local function save(as_new, arm)
  local p = capture()
  assert(p.name:find("%S"), "Enter a preset name.")
  local i = as_new and #presets+1 or selected
  assert(i <= 65535, "Preset limit reached.")
  if armed[i] or arm then
    for other in pairs(armed) do
      local q = presets[other]
      assert(other == i or q.port ~= p.port or q.ret ~= p.ret,
        "Return pair already selected for song startup: " .. q.name)
    end
  end
  if as_new and p.name == presets[selected].name then p.name = p.name .. " " .. i end
  presets[i],drafts[i] = p,nil
  store_library()
  present(i)
end

local function show()
  init_library()
  if dialog and dialog.visible then dialog:show(); return end
  if not vb then
    vb = renoise.ViewBuilder()
    local stereo_pairs = {}
    for ch=1,255,2 do stereo_pairs[#stereo_pairs+1] = ("%d–%d"):format(ch,ch+1) end
    local function pair(label,id)
      return vb:row {vb:text{text=label},vb:popup{id=id,items=stereo_pairs,value=1}}
    end
    vb:column {id="body",margin=8,spacing=6,
      vb:row {spacing=6, vb:popup{id="preset",items={"FX 1"},value=1,notifier=function(i)
        if not updating and i ~= selected then drafts[selected]=capture(); present(i) end end},
        vb:button{text="Charger",id="load",notifier=on_error(function() present(selected,true) end)},
        vb:textfield{id="name",width=150,text=""},vb:button{text="Save",id="save",notifier=on_error(function() save(false) end)},
        vb:button{text="Save as new",id="copy",notifier=on_error(function() save(true) end)}},
      vb:row {spacing=6,vb:checkbox{id="auto",value=false,notifier=on_error(function(value)
        if updating then return end
        if value then
          updating=true; vb.views.auto.value=armed[selected] == true; updating=false
          save(false,true)
        end
        armed[selected] = value or nil
        store_song()
        updating=true; vb.views.auto.value=value; updating=false
      end)}, vb:text{text="Lancer SC au chargement du morceau"}},
      vb:row {spacing=8,pair("Send OUT","send"),pair("Return IN","ret"),vb:text{text="API port"},
        vb:valuebox{id="port",min=1,max=65535,value=52525}},
      vb:text{text="Windows x64 · Renoise API 6.2 · TimoxVasio 1.3.2 stable · Node.js 22+ on PATH"},
      vb:text{text="SuperCollider in Program Files · TimoxVasio engine running · free stereo return"},
      vb:multiline_textfield{id="code",text="",width=620,height=170,font="mono"},
      vb:text{text="Notes"},vb:multiline_textfield{id="notes",text="",width=620,height=60},
      vb:row {spacing=6,vb:button{id="start",text="Start SC",notifier=on_error(function() start(selected,capture()); monitor() end)},
        vb:button{id="apply",text="Évaluer le code",active=false,notifier=on_error(function() queue_edit(runs[selected],vb.views.code.text) end)},
        vb:button{id="stop",text="Stop",active=false,notifier=on_error(function() stop(selected) end)},
        vb:button{text="Track setup",notifier=function()
          local p=capture()
          renoise.app():show_message(("SC Send (Send Track) → OUT %d–%d\nSource: #Send → SC Send (Keep Source)\nSC Return (track): #Line Input IN %d–%d, L+R → Master"):format(p.send,p.send+1,p.ret,p.ret+1))
        end},
        vb:button{text="Session log",notifier=function() if last_dir[selected] then renoise.app():open_path(last_dir[selected]) end end}},
      vb:multiline_text{id="status",text="",width=620,height=44}}
    present(selected)
  end
  dialog = renoise.app():show_custom_dialog("TimoxVasio SC FX",vb.views.body)
end

local function release_song()
  song_ready = false
  pending,armed = {},{}
  for i in pairs(runs) do stop(i) end
end

local function restore_song()
  if not loaded or not song_ready then return end
  init_library()
  local data = renoise.song().tool_data or ""
  local key,ids = data:match("^([^\n]+)\n([%d,]*)$")
  if key and key == prefs.library_id.value then
    for id in ids:gmatch("%d+") do
      local i=tonumber(id)
      if presets[i] then armed[i],pending[i]=true,true end
    end
  end
  if vb then
    updating=true; vb.views.auto.value=armed[selected] == true; updating=false
  end
  if next(pending) then monitor() end
end

tool:add_menu_entry{name="Main Menu:Tools:TimoxVasio:SC FX...",invoke=show}
tool.tool_finished_loading_observable:add_notifier(function() loaded=true; restore_song() end)
tool.app_new_document_observable:add_notifier(function() song_ready=true; restore_song() end)
tool.app_release_document_observable:add_notifier(release_song)
tool.tool_will_unload_observable:add_notifier(release_song)
