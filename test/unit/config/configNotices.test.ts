// A broken or misspelled .soukformatrc is never ignored in silence: unknown root
// keys are warned about, warnings reach the output channel once each, and an
// unreadable file is announced once per session.
import assert from 'node:assert/strict';
import { parseSoukformatrc } from '../../../src/config/soukformatrc';
import { loadConfigHost, type Host } from '../../helpers/vscodeConfigHost';

const FORMATTING = { tabSize: 4, insertSpaces: true };

describe('.soukformatrc : unknown root keys', () => {
  const messages = (text: string) =>
    parseSoukformatrc(text, 'css', '/x/.soukformatrc').warnings.map((w) => w.message);

  it('warns about a misspelled language section', () => {
    assert.deepEqual(messages('{"javascrpt": {"indent": 2}}'), [
      '.soukformatrc: unknown top-level key "javascrpt" ignored.'
    ]);
  });

  it('accepts $schema, overrides and every supported language section', () => {
    assert.deepEqual(
      messages('{"$schema": "x", "overrides": [], "vue": {}, "typescript": {}, "jsonc": {}}'),
      []
    );
  });
});

describe('.soukformatrc : what the host says while formatting', () => {
  let host: Host;
  const read = (rel = 'a.css') =>
    host.module.readResolvedOptions(host.document('css', rel), 'css', FORMATTING);

  beforeEach(() => {
    host = loadConfigHost();
  });
  afterEach(() => host.dispose());

  it('logs each warning once, however many formats follow', () => {
    host.write({ '.soukformatrc': '{"javascrpt": {}, "css": {"indnet": 2}}' });
    read();
    read();
    read('b.css');
    assert.equal(host.state.lines.length, 2);
    assert.ok(host.state.lines.every((line) => line.startsWith('[config] ')));
    assert.ok(host.state.lines.some((line) => line.includes('javascrpt')));
    assert.ok(host.state.lines.some((line) => line.includes('indnet')));
    assert.deepEqual(host.state.toasts, [], 'a readable file raises no toast');
  });

  it('announces an unreadable file once per session, with Show Details', async () => {
    host.write({ '.soukformatrc': '{"css": ' });
    host.state.pick = 'Show Details';
    read();
    read();
    await new Promise((done) => setImmediate(done));
    assert.deepEqual(host.state.toasts, [
      'Tidy: .soukformatrc could not be read, so its options are not applied.'
    ]);
    assert.equal(host.state.lines.length, 1);
    assert.match(host.state.lines[0], /malformed JSONC/);
    assert.equal(host.state.shown, 1);
  });

  it('says nothing without a .soukformatrc', () => {
    read();
    assert.deepEqual(host.state.lines, []);
    assert.deepEqual(host.state.toasts, []);
  });
});
