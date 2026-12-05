// Retour d'effet stéréo pour une piste d'envoi Renoise.
(
// Arguments facultatifs : premier canal d'entrée et de sortie (numérotés depuis 1).
var entreeSC = (thisProcess.argv.at(0) ? "1").asInteger - 1;
var sortieSC = (thisProcess.argv.at(1) ? "1").asInteger - 1;
var effet = SynthDef(\timoxGrains, {
    var entree = SoundIn.ar(entreeSC + [0, 1]);
    var grains = PitchShift.ar(entree, 0.12, [1.5, 2], 0.03, 0.05);
    Out.ar(sortieSC, DelayN.ar(grains, 0.16, [0.08, 0.16]) * 0.65);
});

s.options.device = "TIMOX_DEVICE".getenv ? "ASIO : TimoxVasio";
if([entreeSC, sortieSC].any({ |canal| (canal < 0) or: { canal > 254 } }), {
    Error("Premiers canaux attendus entre 1 et 255").throw;
});
s.options.numInputBusChannels = entreeSC + 2;
s.options.numOutputBusChannels = sortieSC + 2;
s.waitForBoot({
    effet.play(s);
});
)
