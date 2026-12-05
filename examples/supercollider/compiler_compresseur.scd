// Prépare le SynthDef pour scsynth lancé directement depuis PowerShell.
(
var dossier = thisProcess.argv[0];
var source = thisProcess.nowExecutingPath.dirname +/+ "compresseur_def.scd";
try {
    if(dossier.isNil) { Error("Indiquer le dossier de destination").throw };
    source.load;
    ~timoxCompresseurDef.writeDefFile(dossier);
    0.exit;
} { |erreur| erreur.reportError; 1.exit };
)
