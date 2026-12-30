// Run from the pinned SCMixer checkout. The portable export drops the design-time path.
// See SCMixer engine/tests/portable-link-file.test.js, linkFileModel().
import { writeFileSync } from 'node:fs';
import { addSource, emptySession } from './engine/src/session/session-model.js';
import { storedSession } from './engine/src/session/session-lanes.js';
import { portableModel } from './engine/src/session/portable.js';

const { session } = addSource(emptySession(), { name: 'Lecteur', firstChannel: 1, width: 2 });
const content = storedSession(session);
const [source] = content.sources;
source.inputs = [];
delete source.firstChannel;
source.file = { path: 'reference.wav', loop: false, playing: false, link: true };
const { graph } = portableModel({ content });
writeFileSync('models/lecteur.json', JSON.stringify({ format: 'scmixer.mixer.v3', graph, layout: {} }));
