(
var dir = thisProcess.argv[0], port = thisProcess.argv[1].asInteger;
var options = ServerOptions.new, serial = 1, synth;
options.numInputBusChannels = 2;
options.numOutputBusChannels = 2;
s = Server.remote(\timoxFx, NetAddr("127.0.0.1", port), options);
Server.default = s;
Routine({
    var file, fx, def, next, outcome, errorText, failed, wake = Condition.new;
    while({ s.serverRunning.not }, { 0.1.wait });
    failed = OSCFunc({ |msg| errorText = msg.asString }, '/fail', s.addr);
    OSCFunc({ |msg, time, sender|
        if(sender.ip == "127.0.0.1", { wake.unhang });
    }, '/timox/scfx/evaluate');
    File.use(dir +/+ "language-port", "w", { |f| f.write(NetAddr.langPort.asString) });
    loop {
        file = dir +/+ ("edit-" ++ serial ++ ".scd");
        if(File.exists(file), {
            outcome = "ok-";
            errorText = nil;
            try {
                fx = thisProcess.interpreter.executeFile(file);
                if(fx.isKindOf(Function).not, { Error("Expected an SC function.").throw });
                def = SynthDef(\timoxFxInsert, { Out.ar(0, fx.value(SoundIn.ar([0, 1])).asArray.wrapExtend(2).keep(2)) });
                def.send(s);
                s.sync;
                if(errorText.notNil, { Error(errorText).throw });
                next = if(synth.isNil, { Synth.tail(RootNode(s), def.name) }, { Synth.replace(synth, def.name) });
                s.sync;
                if(errorText.notNil, { Error(errorText).throw });
                synth = next;
            } { |err|
                err.reportError;
                errorText = err.errorString;
                outcome = "error-";
            };
            File.use(dir +/+ (outcome ++ serial), "w", { |f| f.write(errorText ? "OK") });
            serial = serial + 1;
        }, { wake.hang });
    };
}).play(AppClock);
)
