local tool = renoise.tool()
local insert = require("insert")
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

local function store_song(force)
  local song = renoise.song()
  if not song then return end
  local ids = {}
  for i=1,#presets do if armed[i] then ids[#ids+1] = tostring(i) end end
  if #ids == 0 and not song.tool_data and not force then return end
  if prefs.library_id.value == "" then
    prefs.library_id.value = tostring(os.time()) .. "-" .. os.tmpname():match("[^/\\]+$")
  end
  song.tool_data = prefs.library_id.value .. "\n" .. table.concat(ids, ",")
end

local function local_song()
  local song = renoise.song()
  if song and prefs.library_id.value ~= "" and
    (song.tool_data or ""):match("^([^\n]+)") == prefs.library_id.value then return song end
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

local function notify_language(run)
  local port = tonumber(read(run,"language-port"))
  if not port then return end
  local socket, err = renoise.Socket.create_client("127.0.0.1",port,renoise.Socket.PROTOCOL_UDP)
  if not socket then return err end
  local ok, message = pcall(function()
    socket:send(renoise.Osc.Message("/timox/scfx/evaluate"):to_binary_data())
  end)
  socket:close()
  if ok then run.oscTicks = 7 end
  if not ok then return tostring(message) end
end

local function queue_edit(run, code)
  local serial = run.sequence + 1
  local name = "edit-" .. serial .. ".scd"
  write(run, name .. ".tmp", code)
  assert(os.rename(run.dir .. "/" .. name .. ".tmp", run.dir .. "/" .. name))
  run.sequence = serial
  if serial > 1 then notify_language(run) end
end

local phase = 0
local function animate()
  local run = runs[selected]
  if not (dialog and dialog.visible and run and not run.stopping) then
    tool:remove_timer(animate)
    return
  end
  phase = (phase + 1) % 12
  run.oscTicks = math.max(0,(run.oscTicks or 0)-1)
  for _,id in ipairs({"sendLeft","sendRight","retLeft","retRight","oscLeft","oscRight"}) do
    vb.views[id]:update()
  end
end

local function graph()
  local function label(text,width,style,id)
    return vb:text{id=id,text=text,width=width,align="center",style=style or "normal"}
  end
  local function arrow(id,leg,reverse)
    return vb:canvas{id=id,width=84,height=14,mode="transparent",render=function(ctx)
      local r=runs[selected]
      local active=r and not r.stopping and (r[leg]==true or (leg=="oscTicks" and (r.oscTicks or 0)>0))
      local color=leg=="oscTicks" and {241,182,85} or {88,201,187}
      ctx.fill_color=active and color or {108,112,118}
      ctx:fill_rect(3,6,78,2)
      for i=0,4 do ctx:fill_rect(reverse and 2+i or 80-i,6-i,1,2+2*i) end
      if active then
        local position=leg=="oscTicks" and (7-r.oscTicks)*11 or phase*6
        ctx:fill_rect(reverse and 75-position or 4+position,4,5,6)
      end
    end}
  end
  return vb:column{spacing=1,
    vb:column{style="group",vb:row{label("Renoise",188,"strong"),label("",84),label("TimoxVasio · ASIO",214,"strong"),
      label("",84),label("SuperCollider",190,"strong")},
    vb:row{label("OUT",188,nil,"graphSend"),arrow("sendLeft","sendOn"),label("Départ stéréo",214),
      arrow("sendRight","sendOn"),label("scsynth IN 1–2",190)},
    vb:row{label("IN",188,nil,"graphReturn"),arrow("retLeft","returnOn",true),label("Retour stéréo",214),
      arrow("retRight","returnOn",true),label("scsynth OUT 1–2",190)}},
    vb:space{height=3},
    vb:row{label("Évaluer le code",188),arrow("oscLeft","oscTicks"),label("OSC direct · localhost",214),
      arrow("oscRight","oscTicks"),label("sclang",190)}}
end

local function status()
  if not vb then return end
  local run = runs[selected]
  local send = run and run.send or vb.views.send.value*2-1
  local ret = run and run.ret or vb.views.ret.value*2-1
  vb.views.graphSend.text = ("#Send · OUT %d–%d"):format(send,send+1)
  vb.views.graphReturn.text = ("#Line Input · IN %d–%d"):format(ret,ret+1)
  if dialog and dialog.visible then
    if run and not tool:has_timer(animate) then tool:add_timer(animate,100) end
    if not run then
      if tool:has_timer(animate) then tool:remove_timer(animate) end
      for _,id in ipairs({"sendLeft","sendRight","retLeft","retRight","oscLeft","oscRight"}) do vb.views[id]:update() end
    end
  end
  vb.views.status.text = messages[selected] or "Stopped."
  vb.views.start.active = not run
  vb.views.stop.active = run ~= nil and not run.stopping
  vb.views.apply.active = run ~= nil and run.running and not run.stopping or false
end

local function shell_path(p)
  assert(not p:find('[%%!"\r\n]'), "Unsupported shell character in the Windows path")
  return '"' .. p .. '"'
end

local function unbind_mix(run)
  if run.mix_param then
    run.mix_param.value_observable:remove_notifier(run.mix_changed)
    run.mix_socket:close()
    run.mix_param = nil
  end
end

local function sync_insert(i,run)
  local song = local_song()
  if not song then return end
  local ready = run and run.running and run.sendOn and run.returnOn and not run.stopping
  insert.sync(song,i,ready == true)
  local param = ready and insert.mix(song,i) or nil
  if not run or (not param and not run.mix_param) then return end
  if param and run.mix_changed and param.value_observable:has_notifier(run.mix_changed) then return end
  unbind_mix(run)
  if not param then return end
  local port = tonumber(read(run,"language-port"))
  if not port then return end
  run.mix_socket = renoise.Socket.create_client("127.0.0.1",port,renoise.Socket.PROTOCOL_UDP)
  if not run.mix_socket then return end
  run.mix_param = param
  run.mix_changed = function()
    local wet = (param.value-param.value_min)/(param.value_max-param.value_min)
    local packet = renoise.Osc.Message("/timox/scfx/mix",{{tag="f",value=wet}})
    pcall(function() run.mix_socket:send(packet:to_binary_data()) end)
  end
  param.value_observable:add_notifier(run.mix_changed)
  run.mix_changed()
end

local function check_insert_channels(i,p)
  local song = local_song()
  if song then
    local send, ret = insert.channels(song,i)
    assert(not send or (send==p.send and ret==p.ret), "Les canaux du preset doivent correspondre à ceux de l’insert.")
    return send
  end
end

local function start(i, p)
  if runs[i] then return end
  local send = check_insert_channels(i,p)
  local song = local_song()
  for other,run in pairs(runs) do
    assert(run.port ~= p.port or run.ret ~= p.ret, "Return pair already used by another SC FX server.")
    if song and run.port == p.port and run.send == p.send then
      assert(not send and not insert.channels(song,other), "La paire de départ de cet insert est déjà utilisée.")
    end
  end
  local run = {dir=os.tmpname() .. ".scfx", port=p.port, send=p.send, ret=p.ret, sequence=0, age=0}
  assert(os.mkdir(run.dir))
  queue_edit(run, p.code)
  local cmd = "powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File " ..
    shell_path(tool.bundle_path .. "session.ps1") .. " Launch " .. shell_path(run.dir) ..
    (" %d %d %d %d 2>&1"):format(p.send,p.ret,p.port,i)
  run.pipe = assert(io.popen(cmd, "r"))
  runs[i], messages[i] = run, "Démarrage de SuperCollider…"
  last_dir[i] = run.dir
  status()
end

local function stop(i)
  pending[i] = nil
  local run = runs[i]
  if run and not run.stopping then
    write(run,"stop"); run.stopping = true; sync_insert(i,run); messages[i] = "Stopping..."; status()
  end
end

local function tick()
  local draining = false
  for i,run in pairs(runs) do
    local done = read(run,"done")
    local state = read(run,"status")
    run.age = run.age + 1
    if not done and not state and run.age >= 90 then
      write(run,"stop"); done = "SuperCollider launcher unavailable."
    end
    if done then
      unbind_mix(run)
      sync_insert(i,nil)
      run.pipe:close(); runs[i] = nil; messages[i] = done
      if armed[i] and not run.stopping then renoise.app():show_status(presets[i].name .. " · " .. done) end
    else
      draining = draining or run.stopping
      run.running = (state and state:find("Running",1,true) == 1) or read(run,"ok-1") ~= nil
      local routing = read(run,"routing") or ""
      run.sendOn = routing:sub(1,1) == "1"
      run.returnOn = routing:sub(3,3) == "1"
      sync_insert(i,run)
      if not run.stopping then
        local err = read(run,"error-" .. run.sequence)
        if run.running and run.sequence > 1 and not err and not read(run,"ok-" .. run.sequence) then
          err = notify_language(run)
        end
        messages[i] = err or state or messages[i]
      end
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

local function choose_saved()
  if prefs.library.value == "" then
    renoise.app():show_message("Aucune sauvegarde.")
    return
  end
  local entries = {}
  for i,p in ipairs(presets) do
    entries[i] = {name=p.name, selected=i==selected, invoke=function()
      if i~=selected then drafts[selected]=capture() end
      present(i,true)
    end}
  end
  renoise.app():show_menu(dialog,entries,vb.views.load)
end

local function save(as_new, arm)
  local p = capture()
  assert(p.name:find("%S"), "Enter a preset name.")
  local i = as_new and #presets+1 or selected
  assert(i <= 65535, "Preset limit reached.")
  if not as_new then check_insert_channels(i,p) end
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
  if vb then drafts[selected] = capture() end
  do
    vb = renoise.ViewBuilder()
    local stereo_pairs = {}
    for ch=1,255,2 do stereo_pairs[#stereo_pairs+1] = ("%d–%d"):format(ch,ch+1) end
    local function pair(label,id)
      return vb:row {vb:text{text=label},vb:popup{id=id,items=stereo_pairs,value=1,
        notifier=function() if not updating and vb.views.graphSend then status() end end}}
    end
    vb:column {id="body",margin=8,spacing=6,
      vb:row {spacing=6, vb:popup{id="preset",width=205,items={"FX 1"},value=1,notifier=function(i)
        if not updating and i ~= selected then drafts[selected]=capture(); present(i) end end},
        vb:button{text="Charger…",id="load",notifier=on_error(choose_saved)},
        vb:textfield{id="name",width=240,text=""},vb:button{text="Save",id="save",notifier=on_error(function() save(false) end)},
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
      graph(),
      vb:text{text="Windows x64 · Renoise API 6.2 · TimoxVasio 1.3.2 stable"},
      vb:text{text="SuperCollider in Program Files · TimoxVasio engine running · free stereo return"},
      vb:multiline_textfield{id="code",text="",width=760,height=220,font="mono"},
      vb:text{text="Notes"},vb:multiline_textfield{id="notes",text="",width=760,height=70},
      vb:row {spacing=6,vb:button{id="start",text="Start SC",notifier=on_error(function() start(selected,capture()); monitor() end)},
        vb:button{id="apply",text="Évaluer le code",active=false,notifier=on_error(function() queue_edit(runs[selected],vb.views.code.text) end)},
        vb:button{id="stop",text="Stop",active=false,notifier=on_error(function() stop(selected) end)},
        vb:button{id="attach",text="Insérer sur la piste",notifier=on_error(function()
          local p=capture()
          assert(p.name:find("%S"), "Nommez l’effet.")
          local run=runs[selected]
          assert(not run or (p.send==run.send and p.ret==run.ret and p.port==run.port),
            "Les canaux et le port doivent correspondre à la session active.")
          local song=renoise.song()
          assert(not song.tool_data or song.tool_data=="" or local_song(), "Ce morceau utilise une autre bibliothèque SC FX.")
          for other,active in pairs(runs) do
            assert(other==selected or active.port~=p.port or (active.send~=p.send and active.ret~=p.ret),
              "Une autre session utilise le départ ou le retour de cet insert.")
          end
          insert.attach(song,selected,p.name,p.send,p.ret)
          presets[selected]=p
          store_library()
          store_song(true)
          sync_insert(selected,run)
        end)},
        vb:button{text="Session log",notifier=function() if last_dir[selected] then renoise.app():open_path(last_dir[selected]) end end}},
      vb:multiline_text{id="status",text="",width=760,height=28}}
    present(selected)
  end
  dialog = renoise.app():show_custom_dialog("TimoxVasio SC FX",vb.views.body)
  status()
end

local function release_song()
  song_ready = false
  pending,armed = {},{}
  for i in pairs(runs) do stop(i) end
end

local function restore_song()
  if not loaded or not song_ready then return end
  init_library()
  local song = renoise.song()
  insert.bypass_all(song)
  local data = song.tool_data or ""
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

tool:add_menu_entry{name="DSP Device:TimoxVasio:Éditer SC FX...",invoke=on_error(function()
  local song=assert(local_song(),"Ce morceau ne référence pas la bibliothèque SC FX locale.")
  local i=assert(insert.selected(song),"Sélectionnez un device de l’insert SC FX.")
  show()
  assert(presets[i],"Preset SC FX introuvable.")
  if i~=selected then drafts[selected]=capture(); present(i) end
end)}
tool:add_menu_entry{name="Main Menu:Tools:TimoxVasio:SC FX...",invoke=show}
tool.tool_finished_loading_observable:add_notifier(function() loaded=true; restore_song() end)
tool.app_new_document_observable:add_notifier(function() song_ready=true; restore_song() end)
tool.app_release_document_observable:add_notifier(release_song)
tool.tool_will_unload_observable:add_notifier(release_song)
