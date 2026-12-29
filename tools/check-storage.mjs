import assert from 'node:assert/strict';
const store=new Map();let denied=false;
globalThis.localStorage={getItem:k=>store.get(k)??null,setItem:(k,v)=>{if(denied)throw Error('quota');store.set(k,v);}};
const s=await import('../scripts/core/storage.js');const key='echo-reader-state-v1';let n=0;const pass=name=>console.log('PASS',++n,name);
s.updateState({currentChapterId:'chapter-042',currentChapterNumber:42,readChapterIds:['chapter-001']});s.updateReaderSettings({fontSize:24,theme:'light'});assert.equal(s.getState().currentChapterNumber,42);pass('settings preserve reading progress');
s.resetProgress();assert.equal(s.getState().currentChapterId,null);assert.equal(s.getState().readerSettings.fontSize,24);store.set(key,'corrupt');assert.equal(s.getState().currentChapterId,null);assert.deepEqual(s.getState().readChapterIds,[]);pass('corrupt primary does not resurrect intentionally reset progress');
denied=true;const warn=console.warn;console.warn=()=>{};s.updateReaderSettings({fontSize:28});assert.equal(s.getState().readerSettings.fontSize,28);denied=false;s.updateReaderSettings({theme:'dark'});console.warn=warn;assert.equal(s.getState().readerSettings.fontSize,28);store.set(key,'corrupt');assert.equal(s.getState().readerSettings.fontSize,28);pass('volatile state survives quota and is mirrored after recovery');
const earlier = s.nextPositionRevision();
s.updateState({positionRevision: earlier, currentChapterId: 'chapter-058'});
const later = s.nextPositionRevision();
s.updateState({positionRevision: later, currentChapterId: 'chapter-059', lastScrollTop: 123});
s.updateState({positionRevision: earlier, currentChapterId: 'chapter-058', lastScrollTop: 777});
assert.equal(s.getState().currentChapterId, 'chapter-059');
assert.equal(s.getState().lastScrollTop, 123);
s.markChapterRead('chapter-058', earlier);
assert.deepEqual(s.getState().readChapterIds, []);
pass('delayed scroll and read marker cannot replace newer progress');

const reset = s.resetProgress();
for (const revision of [null, earlier, later, reset.positionRevision]) {
  s.updateState({positionRevision: revision, currentChapterId: 'chapter-058'});
  assert.equal(s.getState().currentChapterId, null);
}
s.updateState({positionRevision: s.nextPositionRevision(), currentChapterId: 'chapter-001'});
assert.equal(s.getState().currentChapterId, 'chapter-001');
assert.equal(s.getState().readerSettings.fontSize, 28);
pass('reset wins over stale writes and allows a new, deliberate chapter choice');
// Даже свежая прокрутка не является новым выбором главы после сброса.
const former = s.getState().resetRevision;
const cleared = s.resetProgress();
s.updateState({positionRevision: s.nextPositionRevision(), currentChapterId: 'chapter-001', lastScrollTop: 875}, former);
assert.deepEqual(s.getState(), cleared);
const chosen = s.updateState({positionRevision: s.nextPositionRevision(), currentChapterId: 'chapter-001',
  lastScrollTop: 611}, cleared.resetRevision);
assert.equal(chosen.lastScrollTop, 611);
s.updateState({positionRevision: s.nextPositionRevision(), currentChapterId: 'chapter-001', lastScrollTop: 777}, former);
s.markChapterRead('chapter-001', chosen.positionRevision, former);
assert.deepEqual(s.getState(), chosen);
pass('pre-reset scroll and read marker cannot replace a fresh selection of the same chapter');

// Код старого выпуска переписал обе известные ему записи без номера сброса.
const legacy = JSON.stringify({...chosen, resetRevision: undefined, currentChapterId:'chapter-002',
  lastScrollTop:875, positionRevision:s.nextPositionRevision()});
store.set(key, legacy);
store.set(key+'-backup', legacy);
assert.deepEqual(s.getState(), chosen);
assert.deepEqual(JSON.parse(store.get(key)), chosen);
assert.deepEqual(JSON.parse(store.get(key+'-backup')), chosen);
pass('post-reset snapshot survives a legacy tab writing both v1 copies');
console.log('Total:',n);
