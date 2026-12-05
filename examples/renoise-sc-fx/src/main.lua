local tool = renoise.tool()
local vb, dialog, pipe, session, sequence
local prefs = renoise.Document.create("TimoxScFx") {
  send = 3, ret = 1, api_port = 52525,
  effect = "{ |input| DelayN.ar(input, 0.25, [0.12, 0.185]) * 0.7 }"
}
tool.preferences = prefs

local examples = [[// Alternatives: replace the active function with one line below, then Evaluate.
// { |input| LPF.ar(input, 1800) }                       // Low-pass · 1.8 kHz
// { |input| (input * 3).tanh * 0.4 }                   // Saturation
// { |input| FreeVerb2.ar(input[0], input[1], 1, 0.8) }  // Stereo reverb · 100% wet]]

local advanced = [[// Modulation & space:
// { |input| input * SinOsc.kr(4, [0, pi]).range(0.25, 1) }  // Stereo tremolo · opposite L/R phase
// { |input| var env = Amplitude.kr(input, 0.01, 0.18); RLPF.ar(input, env.clip(0, 1).linexp(0, 1, 300, 3600), 0.35) }  // Envelope wah · attack 10 ms, release 180 ms
// { |input| var tap = SinOsc.kr([0.21, 0.27]).range(0.18, 0.19); LPF.ar(CombC.ar(input, 0.2, tap, 1.4), 3800) * 0.4 }  // Modulated stereo echo · 180–190 ms
// { |input| var octave = PitchShift.ar(HPF.ar(input, 200), 0.2, 2); var taps = AllpassC.ar(octave, 0.1, [0.061, 0.089], 1.2); FreeVerb2.ar(taps[0], taps[1], 1, 0.85, 0.5) * 0.5 }  // Shimmer · octave → diffusion → reverb]]

local function write(name, data)
  local f = assert(io.open(session .. "/" .. name, "wb"))
  assert(f:write(data or ""))
  assert(f:close())
end

local function read(name)
  local f = io.open(session .. "/" .. name, "rb")
  if not f then return nil end
  local data = f:read("*a")
  f:close()
  return data
end

local function on_error(fn)
  return function()
    local ok, err = pcall(fn)
    if not ok then renoise.app():show_error(tostring(err)) end
  end
end

local function evaluate()
  local index = sequence + 1
  local name = "edit-" .. index .. ".scd"
  write(name .. ".tmp", vb.views.code.text)
  assert(os.rename(session .. "/" .. name .. ".tmp", session .. "/" .. name))
  sequence = index
  prefs.effect.value = vb.views.code.text
end

local age = 0
local function tick()
  local done = read("done")
  if done then
    vb.views.status.text = done
    tool:remove_timer(tick)
    pipe:close()
    pipe = nil
    vb.views.start.active = true
    vb.views.stop.active = false
    vb.views.apply.active = false
    return
  end
  age = age + 1
  local status = read("status")
  if age == 90 and not status then
    vb.views.status.text = "Launcher unavailable. Check Node.js 22+ on PATH."
    write("stop")
    tool:remove_timer(tick)
    pipe:close()
    pipe = nil
    vb.views.start.active = true
    vb.views.stop.active = false
    vb.views.apply.active = false
    return
  end
  local err = read("error-" .. sequence)
  if err and #err > 0 then
    vb.views.status.text = err
  elseif status and #status > 0 then
    vb.views.status.text = status
    vb.views.apply.active = status:find("Running", 1, true) == 1
  end
end

local function shell_path(p)
  assert(not p:find('[%%!"\r\n]'), "Unsupported shell character in the Windows path")
  return '"' .. p .. '"'
end

local function start()
  if pipe then return end
  local probe = assert(io.popen("node.exe --version 2>nul", "r"))
  local major = tonumber((probe:read("*l") or ""):match("^v(%d+)"))
  probe:close()
  assert(major and major >= 22, "Node.js 22+ is required on PATH.")
  local send, ret = vb.views.send.value * 2 - 1, vb.views.ret.value * 2 - 1
  prefs.send.value, prefs.ret.value, prefs.api_port.value = send, ret, vb.views.port.value
  session = os.tmpname() .. ".scfx"
  assert(os.mkdir(session))
  age, sequence = 0, 0
  evaluate()
  local cmd = "node.exe " .. shell_path(tool.bundle_path .. "supervisor.mjs") .. " " ..
    shell_path(session) .. (" %d %d %d 2>&1"):format(send, ret, prefs.api_port.value)
  pipe = assert(io.popen(cmd, "r"))
  vb.views.status.text = "Starting..."
  vb.views.start.active = false
  vb.views.stop.active = true
  tool:add_timer(tick, 500)
end

local function stop()
  if pipe then write("stop") end
end

local function show()
  if dialog and dialog.visible then dialog:show(); return end
  if not vb then
    vb = renoise.ViewBuilder()
    local stereo_pairs = {}
    for ch = 1, 255, 2 do stereo_pairs[#stereo_pairs + 1] = ("%d–%d"):format(ch, ch + 1) end
    local function pair(label, id, first)
      return vb:row { vb:text { text=label }, vb:popup { id=id, items=stereo_pairs, value=math.ceil(first / 2) } }
    end
    vb:column { id="body", margin=8, spacing=6,
      vb:row { spacing=8, pair("Send OUT", "send", prefs.send.value),
        pair("Return IN", "ret", prefs.ret.value), vb:text { text="API port" },
        vb:valuebox { id="port", min=1, max=65535, value=prefs.api_port.value } },
      vb:text { text="Windows x64 · Renoise API 6.2 · TimoxVasio 1.3.2 stable · Node.js 22+ on PATH" },
      vb:text { text="SuperCollider in Program Files · TimoxVasio engine running · free stereo return" },
      vb:multiline_textfield { id="code", text=prefs.effect.value ..
        (prefs.effect.value:find("// Alternatives:", 1, true) and "" or "\n\n" .. examples) ..
        (prefs.effect.value:find("// Modulation & space:", 1, true) and "" or "\n\n" .. advanced),
        width=620, height=195, font="mono" },
      vb:row { spacing=6, vb:button { id="start", text="Start", notifier=on_error(start) },
        vb:button { id="apply", text="Evaluate", active=false, notifier=on_error(evaluate) },
        vb:button { id="stop", text="Stop", active=false, notifier=on_error(stop) },
        vb:button { text="Session log", notifier=function() if session then renoise.app():open_path(session) end end } },
      vb:multiline_text { id="status", text="Stopped.", width=520, height=44 }
    }
  end
  dialog = renoise.app():show_custom_dialog("TimoxVasio SC FX", vb.views.body)
end

tool:add_menu_entry { name="Main Menu:Tools:TimoxVasio:SC FX...", invoke=show }
tool.tool_will_unload_observable:add_notifier(stop)
