const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const manifestPath = process.argv[2] || path.join(__dirname, '../android/app/src/main/AndroidManifest.xml');
const manifest = fs.readFileSync(manifestPath, 'utf8');
const microphone = [...manifest.matchAll(/<uses-permission\b[^>]*>/g)]
  .map(match => match[0])
  .filter(tag => /android:name\s*=\s*["']android\.permission\.RECORD_AUDIO["']/.test(tag));
assert.ok(microphone.length, 'Android voice notes need RECORD_AUDIO in the generated manifest.');
assert.ok(microphone.every(tag => !/tools:node\s*=\s*["']remove(?:All)?["']/.test(tag)),
  'A config plugin is blocking RECORD_AUDIO. Check the photo-picker microphone setting.');
console.log('Android manifest allows opt-in voice-note recording.');
