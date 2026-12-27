import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanAudioUrl, buildTracks, defaultTrackIndex, isOverseas } from '../src/share-card.ts';
import { encodeQr } from '../src/qr.ts';
import { lessonAudio } from '../src/endpoints.ts';
import { CatalogStore, PROD_ORIGIN, speakerCoverSlug } from '../src/catalog.ts';

const lesson = (o = {}) => ({ title: 't', audioUrl: '', ...o });

test('cleanAudioUrl 去 #片段 / &quot; 脏尾，保留 %2F', () => {
  assert.equal(cleanAudioUrl('https://ochopechurch.org/a/b.mp3#TRPLINKPROCESSED'), 'https://ochopechurch.org/a/b.mp3');
  assert.equal(cleanAudioUrl('https://x.org/a.mp3&quot;&gt;'), 'https://x.org/a.mp3');
  assert.equal(cleanAudioUrl('https://cdn.gty.org/a%2Fb.mp3'), 'https://cdn.gty.org/a%2Fb.mp3');
  assert.ok(!cleanAudioUrl('https://cdn.gty.org/a%2Fb.mp3').includes('%252F'));
  assert.equal(cleanAudioUrl(''), '');
});

test('cleanAudioUrl 相对路径锁自定义域，r2.dev 改写', () => {
  assert.equal(cleanAudioUrl('audio/x.m4a'), 'https://td-audio.askbible.me/audio/x.m4a');
  assert.equal(cleanAudioUrl('/audio/x.m4a?v=ab12'), 'https://td-audio.askbible.me/audio/x.m4a');
  assert.equal(cleanAudioUrl('https://pub-abc.r2.dev/audio/x.m4a'), 'https://td-audio.askbible.me/audio/x.m4a');
});

test('buildTracks 过滤 desiringgod、无音频返回空', () => {
  const r = buildTracks(lesson({ audioUrl: 'https://audio.desiringgod.org/a.mp3', audioLabel: '外链' }));
  assert.equal(r.tracks.length, 0);
  assert.deepEqual(r.dropped, ['外链']);
  assert.equal(buildTracks(lesson()).tracks.length, 0);
});

test('buildTracks 自家镜像优先、标签互不重复', () => {
  const l = lesson({
    audioUrl: 'https://cdn.gty.org/a.mp3', audioLabel: '中文原声',
    audioAlts: [{ label: '中文原声', audioUrl: 'audio/a.m4a' }],
    originalAudioUrl: 'https://ochopechurch.org/o.mp3#TRPLINKPROCESSED',
  });
  const { tracks } = buildTracks(l);
  assert.equal(tracks.length, 3);
  assert.equal(new URL(tracks[0].url).hostname, 'td-audio.askbible.me');
  assert.equal(new Set(tracks.map((t) => t.label)).size, tracks.length);
  assert.ok(tracks[1].overseas && tracks[2].overseas && !tracks[0].overseas);
  assert.ok(isOverseas('https://mic.s3.us-east-1.amazonaws.com/a.mp3'));
});

test('defaultTrackIndex：默认优先自家；用户正在听的非默认版本照旧', () => {
  const l = lesson({ audioUrl: 'https://cdn.gty.org/a.mp3', audioLabel: '官方中文', audioAlts: [{ label: '中文配音', audioUrl: 'audio/a.m4a' }, { label: '英文原声', audioUrl: 'https://cdn.gty.org/e.mp3' }] });
  const { tracks } = buildTracks(l);
  assert.equal(tracks[defaultTrackIndex(tracks, 'https://cdn.gty.org/a.mp3', l)].label, '中文配音');
  assert.equal(tracks[defaultTrackIndex(tracks, 'https://cdn.gty.org/e.mp3', l)].label, '英文原声');
});

test('encodeQr 对 213+ 字符长 URL 成码', () => {
  const url = 'https://cdn.gty.org/' + 'a%2Fb'.repeat(40) + '.mp3';
  assert.ok(url.length > 213);
  const q = encodeQr(url);
  assert.ok(q.size >= 41 && typeof q.dark(0, 0) === 'boolean');
});

test('分享短址固定生产域名，不取页面来源', () => {
  assert.equal(PROD_ORIGIN, 'https://td.askbible.me');
  const store = new CatalogStore();
  assert.equal(store.shortShareUrl('l', 'nokey', PROD_ORIGIN), null);
  assert.equal(speakerCoverSlug('约翰·派博'), 'piper');
  assert.equal(speakerCoverSlug('高路牧师'), 'gaolu');
  assert.equal(speakerCoverSlug('未署名'), null);
});

test('shareText：MP3 在前、网址备用，无音频时只给网址', async () => {
  const { shareText } = await import('../src/share-text.ts');
  assert.equal(shareText('罗马书 第3课', '高路', 'https://td-audio.askbible.me/a.mp3', 'https://td.askbible.me/1/3'),
    '《罗马书 第3课》 — 高路\n点开直接听：https://td-audio.askbible.me/a.mp3\n完整课程（文字稿 / 笔记）：https://td.askbible.me/1/3');
  assert.equal(shareText('X', '', '', 'https://td.askbible.me/1'), '《X》\n完整课程（文字稿 / 笔记）：https://td.askbible.me/1');
});

test('课程主音频带 tsv 版本号，重配后不吃旧缓存；外链与无版本的不加', () => {
  assert.equal(lessonAudio({ audioUrl: 'audio/macarthur/john-015.m4a', tsv: 'd10.1954.4639' }),
    'https://td-audio.askbible.me/audio/macarthur/john-015.m4a?v=d10-1954-4639');
  assert.equal(lessonAudio({ audioUrl: 'audio/x.m4a' }), 'https://td-audio.askbible.me/audio/x.m4a');
  assert.equal(lessonAudio({ audioUrl: 'https://cdn.gty.org/a.mp3', tsv: 'r1' }), 'https://cdn.gty.org/a.mp3');
  const l = lesson({ audioUrl: 'audio/a.m4a', tsv: 'r1', audioAlts: [{ label: '英文原声', audioUrl: 'audio/a-en.m4a' }] });
  assert.equal(defaultTrackIndex(buildTracks(l).tracks, lessonAudio(l), l), 0);
});
