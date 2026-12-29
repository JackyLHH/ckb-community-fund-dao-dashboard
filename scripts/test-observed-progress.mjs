import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { classifyProgressUpdate, isMeaningfulProgressUpdate, stripForumHtml, progressUpdatePosts } from '../lib/digest-activity.ts';
import { isProposalProgressUpdate } from '../lib/proposal-progress.ts';
import { selectForumProgressUpdates } from '../lib/proposal-update-title.ts';
import { reviewedDetailCache } from '../lib/proposal-detail-ux.ts';
import { proposalOverridesById } from '../lib/proposal-overrides.ts';
import { translateMissingProposalUpdates } from '../lib/proposal-update-translation.ts';
const fixture = JSON.parse(await readFile(new URL('./fixtures/progress-evidence-nov23.json', import.meta.url), 'utf8'));
const nov26 = JSON.parse(await readFile(new URL('./fixtures/progress-evidence-nov26.json', import.meta.url), 'utf8'));
const grantAnswers = JSON.parse(await readFile(new URL('./fixtures/productathon-grant-answers.json', import.meta.url), 'utf8'));
const fibernuts = JSON.parse(await readFile(new URL('./fixtures/fibernuts-m1-report.json', import.meta.url), 'utf8'));
const testReport = JSON.parse(await readFile(new URL('./fixtures/cellula-test-report.json', import.meta.url), 'utf8'));
const check = (cooked, expected) => {
 assert.equal(isMeaningfulProgressUpdate(cooked), expected, 'Digest: ' + stripForumHtml(cooked).slice(0,110));
 assert.equal(isProposalProgressUpdate(stripForumHtml(cooked)), expected, 'Website: ' + stripForumHtml(cooked).slice(0,110));
};
for (const post of fixture.twine) check(post.cooked, false);
for (const post of [...fixture.rivet, fixture.cellula, testReport]) check(post.cooked, true);
for (const text of [
 'We will order servers next week. Milestone 1 will start after deployment. See our GitHub testnet release.',
 'Servers will be ordered after approval.',
 'We will publish a weekly report after Milestone 3 is completed.',
 'Milestone 1 will be completed next month; see the GitHub release plan.',
 'If we ran all three recovery tests and all three passed on testnet, would you approve?', 'If servers are ordered, setup starts now.',
 'We have not purchased the servers.', 'Have we purchased servers?',
 'Setup starts tomorrow.', 'Deployment has not started.',
 'When deployment is completed, the weekly report is published.',
 'Deployment may have been completed; we still need confirmation.',
 '服务器尚未订购，计划下周付款并开始部署。',
]) check('<p>'+text+'</p>', false);
for (const text of [
 'Servers ordered on 20 November: two KVM 8 machines, paid for 24 months up front.',
 'We have purchased two servers.', 'We paid for hosting.', 'Deployment has started.',
 '已订购两台服务器，已付款，部署现在开始。',
]) check('<p>'+text+'</p>', true);
for (const heading of ['Weekly report', 'Biweekly update', 'Monthly report', 'Test report']) check('<h2>'+heading+'</h2><p>We completed the testnet release and verified the deployment.</p>',true);
const invisibookBreak = '<p>周报</p><p>2026.12.8 ~ 2026.12.20</p><p>休息两周</p>';
const invisibookWork = '<p>周报</p><p>2026.12.7</p><ul><li>开发milestone.4 的的 UTXO的 withdraw和deposit部分的zk功能</li></ul>';
check(invisibookBreak, false);
check(invisibookWork, true);
check('<p>周报</p><p>2026.11.29</p><ul><li>继续上周的事情</li></ul>', true);
check('<h2>Weekly report</h2><p>We are taking a break for two weeks.</p>', false);
check('<h2>Weekly report</h2><p>We will implement the new API next week.</p>', false);
assert.match(proposalOverridesById['10015'].updates.find(row => /\/10015\/34\?/.test(row.url)).titleZh, /Fiber Network/);
check(nov26.twine26.cooked, false);
check(nov26.vellum28.cooked, true);
assert.equal(selectForumProgressUpdates([nov26.twine26], 'ebubedev', '11228', 'twine').length, 0);
assert.match(selectForumProgressUpdates([nov26.vellum28], 'truthixify', '10613', 'vellum')[0].url, /10613\/28$/);
const retrospective = '<p>My previous Community Fund grant was Fiber Studio. We shipped the release and published the completion report.</p>';
for (const tail of ['', '<p>For this proposal, we will complete Milestone 1 next week.</p>', '<p>For this proposal, we have not completed Milestone 1.</p>']) check(retrospective + tail, false);
const mixed = retrospective + '<p>For this proposal, we completed Milestone 1 and deployed the testnet trade flow.</p>';
check(mixed, true);
const mixedPost = { ...nov26.twine26, cooked: mixed };
const mixedSelected = selectForumProgressUpdates([mixedPost], 'ebubedev', '11228', 'twine')[0];
assert.ok(!mixedSelected.title.includes('Fiber Studio'));
assert.ok(mixedSelected.title.includes('Milestone 1'));
const mixedDigest = progressUpdatePosts([{post_number:1,username:'ebubedev'},mixedPost], {last_posted_at:'2026-11-25T08:00:00Z'}, Date.parse('2026-11-25T08:00:00Z'));
assert.equal(mixedDigest.length, 1);
assert.ok(!mixedDigest[0].cooked.includes('Fiber Studio'));
assert.equal(mixedPost.cooked, mixed, 'Do not mutate historical source posts');
check(grantAnswers.cooked, false);
assert.notEqual(classifyProgressUpdate(grantAnswers.cooked).kind,'completion');
assert.equal(selectForumProgressUpdates([grantAnswers],'Fidelcoder','11262','productathon').length,0);
for(const text of [
 'The final report for an older Arbitrum grant is posted under my name.',
 'Here is the Arbitrum final report.',
 'Draft final report',
]) { check('<p>'+text+'</p>',false); assert.notEqual(classifyProgressUpdate('<p>'+text+'</p>').kind,'completion'); }
for(const title of ['Final report','CKB tool — Completion Report','结项报告']) {
 const cooked='<h2>'+title+'</h2><p>All deliverables for this proposal are complete.</p>';
 check(cooked,true);assert.equal(classifyProgressUpdate(cooked).kind,'completion');
}
const scopedAnswer=grantAnswers.cooked+'<p>For this proposal, we deployed the event registration page and tested the checkout. See an earlier Arbitrum final report for background.</p>';
check(scopedAnswer,true);
assert.notEqual(classifyProgressUpdate(scopedAnswer).kind,'completion');
const scopedUpdate=selectForumProgressUpdates([{...grantAnswers,cooked:scopedAnswer}],'Fidelcoder','11262','productathon')[0];
assert.ok(scopedUpdate.title.includes('deployed'));assert.ok(!scopedUpdate.title.includes('Arbitrum'));
const weeklyWithReference='<h2>Weekly report</h2><p>We deployed the registration page.</p><p>See the old Arbitrum final report for background.</p>';
check(weeklyWithReference,true);assert.equal(classifyProgressUpdate(weeklyWithReference).kind,'weekly');
check(fibernuts.cooked, true);
const m1 = { kind: 'milestone', milestone: '1', completion: false };
assert.deepEqual(classifyProgressUpdate(fibernuts.cooked), m1);
assert.match(selectForumProgressUpdates([fibernuts], 'Code3ks', '11051', 'fibernuts')[0].url, /11051\/15$/);
for (const heading of ['M1 delivery report', 'M2 delivery report plan', 'Is the M1 report ready?']) {
 const planned = '<h2>'+heading+'</h2><p>Expected result: all tests should pass after release.</p>';
 check(planned, false);
 assert.notEqual(classifyProgressUpdate(planned).kind, 'milestone');
}
const quoted='<blockquote>'+fixture.cellula.cooked+'</blockquote><p>Is this the plan?</p>';
assert.equal(isMeaningfulProgressUpdate(quoted),false);
assert.equal(selectForumProgressUpdates([{...fixture.cellula,cooked:quoted}],'LusoCryptoLabs','11089','dis-cellula').length,0);
const cellula = selectForumProgressUpdates([fixture.cellula], 'LusoCryptoLabs', '11089', 'dis-cellula');
assert.equal(cellula.length,1); assert.equal(cellula[0].date,'2026-11-20T01:46:03.522Z'); assert.match(cellula[0].url,/11089\/23$/);
assert.equal(selectForumProgressUpdates([{...fixture.cellula,username:'someone-else'}],'LusoCryptoLabs','11089','dis-cellula').length,0);
const reviewed=proposalOverridesById['11089'].updates.find(row=>row.url.endsWith('/23'));
assert.equal(reviewed.author,'LusoCryptoLabs'); assert.equal(reviewed.date,fixture.cellula.created_at);
assert.ok(stripForumHtml(fixture.cellula.cooked).includes(reviewed.titleZh)); assert.ok(stripForumHtml(fixture.cellula.cooked).includes(reviewed.titleEn));
assert.equal(proposalOverridesById['11089'].budgetLabel,'$22,258.48');
const translated=await translateMissingProposalUpdates({id:'11089',updates:[reviewed]},()=>{throw Error('Source bilingual text must not be machine-translated');});
assert.equal(translated.updates[0].titleZh,reviewed.titleZh);
const bundled=await build({entryPoints:[new URL('../api/subscription.ts',import.meta.url).pathname],bundle:true,platform:'node',format:'esm',write:false,footer:{js:'export { buildProgressDigestTopics, digestMessage, telegramDigestMessages };'}});
const api=await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`);
const oldFetch=globalThis.fetch;let selectedSource,sends=0;
globalThis.fetch=async input=>{
 const url=new URL(input instanceof Request?input.url:String(input));
 if(url.host==='talk.nervos.org')return Response.json(selectedSource);
 if(url.pathname==='/api/translation')return Response.json({ok:false});
 if(url.host==='api.resend.com'||url.host==='api.telegram.org')sends++;
 throw Error('Unexpected offline request '+url.host+url.pathname);
};
async function replay(id,author,source,start,end,expected){
 const original={topic_id:id,posts_count:1,last_posted_at:start}; const preserved=structuredClone(original);
 const posts=[{post_number:1,username:author,cooked:'<p>Original proposal</p>',created_at:'2026-11-01T00:00:00Z'},...source.filter(p=>Date.parse(p.created_at)<=Date.parse(end))];
 selectedSource={highest_post_number:posts.at(-1).post_number,post_stream:{posts}};
 const topic={id,title:'[DIS] Historical offline replay',slug:'replay',created_at:'2026-11-01T00:00:00Z',last_posted_at:end,posts_count:posts.length};
 const result=await api.buildProgressDigestTopics(topic,original,Date.parse(start));
 assert.deepEqual(result.map(item=>item.latestPostNumber),expected);
 assert.deepEqual(progressUpdatePosts(posts,original,Date.parse(start)).map(p=>p.post_number),expected);
 assert.deepEqual(original,preserved,'Historical state must not be modified');
 for(const item of result){
  assert.equal(item.latestPostCreatedAt,source.find(p=>p.post_number===item.latestPostNumber).created_at);
  for(const locale of ['zh','en']){
   const mail=api.digestMessage(locale,[],[item],'https://offline.example/unsubscribe');
   const tg=api.telegramDigestMessages(locale,[],[item]).join('\n');
   for(const content of [mail.html,mail.text,tg]) assert.ok(content.includes('/'+item.latestPostNumber));
  }
 }
 return result;
}
try{
 const result=await replay(11089,'LusoCryptoLabs',[fixture.cellula,{...fixture.cellula,post_number:24,username:'other'}],'2026-11-19T08:00:00Z','2026-11-20T08:00:00Z',[23]);
 assert.equal(result[0].budget,'$22,258.48');
 await replay(11228,'ebubedev',fixture.twine,'2026-11-19T08:00:00Z','2026-11-20T08:00:00Z',[]);
 await replay(11228,'ebubedev',fixture.twine,'2026-11-20T08:00:00Z','2026-11-21T08:00:00Z',[]);
 await replay(10739,'Jedi_dtechmaker',fixture.rivet,'2026-11-21T08:00:00Z','2026-11-22T08:00:00Z',[17]);
 await replay(11228,'ebubedev',[nov26.twine26],'2026-11-25T08:00:00Z','2026-11-26T08:00:00Z',[]);
 await replay(10613,'truthixify',[nov26.vellum28],'2026-11-25T08:00:00Z','2026-11-26T08:00:00Z',[28]);
 const mixedReplay=await replay(11228,'ebubedev',[mixedPost],'2026-11-25T08:00:00Z','2026-11-26T08:00:00Z',[26]);
 assert.ok(!mixedReplay[0].latestPostExcerpt.includes('Fiber Studio'));
 await replay(11262,'Fidelcoder',[grantAnswers],'2026-11-26T08:00:00Z','2026-11-27T08:00:00Z',[]);
 const fiberReplay=await replay(11051,'Code3ks',[fibernuts],'2026-11-27T08:00:00Z','2026-11-28T08:00:00Z',[15]);
 assert.deepEqual(fiberReplay[0].updateCategory,m1);
 const ckAutomataFix = {
  post_number:11, username:'Hallab', created_at:'2026-12-23T12:57:22.380Z',
  cooked:'<p>I’ve now fixed the error, also sent you the details you required, we can now test the scheduled payment through CSR on testnet. Thank you</p>',
 };
 const ckAutomataSlug = 'dis-ckautomata-automated-nervos-dao-compensation-harvesting';
 const ckAutomataSource = 'https://talk.nervos.org/t/' + ckAutomataSlug + '/11454/11';
 const ckAutomataTopic = {id:11454,slug:ckAutomataSlug,title:'[DIS] CKAutomata',created_at:'2026-12-10T10:09:14Z',last_posted_at:ckAutomataFix.created_at,posts_count:11};
 const ckAutomataPrevious = {topic_id:11454,posts_count:7,last_posted_at:'2026-12-23T08:22:00Z'};
 const ckAutomataCutoff = Date.parse('2026-12-23T08:22:00Z');
 const ckAutomataPosts = [
  {post_number:1,username:'Hallab',cooked:'<p>Original proposal</p>'},
  {post_number:9,username:'other',created_at:'2026-12-23T10:00:00Z',cooked:'<p>We deployed the CSR testnet service.</p>'},
  {post_number:10,username:'Hallab',created_at:'2026-12-23T11:00:00Z',cooked:'<p>I’m still working on the fix. We will test the scheduled payment on testnet.</p>'},
  ckAutomataFix,
 ];
 selectedSource={highest_post_number:11,post_stream:{posts:ckAutomataPosts}};
 const ckAutomataUpdates = await api.buildProgressDigestTopics(ckAutomataTopic,ckAutomataPrevious,ckAutomataCutoff);
 assert.deepEqual(ckAutomataUpdates.map(item=>item.latestPostNumber),[11]);
 assert.deepEqual(ckAutomataUpdates[0].updateCategory,{kind:'general'});
 assert.equal(proposalOverridesById['11454'].updates[0].url,ckAutomataSource);
 for (const locale of ['zh','en']) {
  const mail = api.digestMessage(locale,[],ckAutomataUpdates,'https://offline.example/unsubscribe');
  const telegram = api.telegramDigestMessages(locale,[],ckAutomataUpdates).join('\n');
  for (const content of [mail.html,mail.text,telegram]) assert.ok(content.includes(ckAutomataSource));
 }
 assert.deepEqual(await api.buildProgressDigestTopics(ckAutomataTopic,{...ckAutomataPrevious,last_posted_at:ckAutomataFix.created_at},ckAutomataCutoff),[]);
 selectedSource={highest_post_number:11,post_stream:{posts:[...ckAutomataPosts.slice(0,-1),{...ckAutomataFix,username:'other'}]}};
 assert.deepEqual(await api.buildProgressDigestTopics(ckAutomataTopic,ckAutomataPrevious,ckAutomataCutoff),[]);
 const vellumCompletionPost = {
  post_number:30, username:'truthixify', created_at:'2026-12-24T15:58:56.857Z',
  cooked:'<p>Vellum grant completion and the upcoming CKBoost challenge</p><p>All three Vellum milestones have been approved, and the grant is complete!</p><p>I’m planning a two-week campaign on CKBoost funded separately from the grant.</p>',
 };
 const vellumSlug = 'dis-vellum-reputation-extension-on-did-ckb';
 const vellumSource = 'https://talk.nervos.org/t/' + vellumSlug + '/10613/30';
 const vellumTopic = {id:10613,slug:vellumSlug,title:'[DIS] Vellum',created_at:'2026-09-29T00:00:00Z',last_posted_at:vellumCompletionPost.created_at,posts_count:30};
 const vellumPrevious = {topic_id:10613,posts_count:28,last_posted_at:'2026-12-24T08:22:00Z'};
 const vellumCutoff = Date.parse('2026-12-24T08:22:00Z');
 const vellumPosts = [
  {post_number:1,username:'truthixify',cooked:'<p>Original proposal</p>'},
  {post_number:29,username:'coordinator',created_at:'2026-12-24T11:00:00Z',cooked:'<p>The final milestone payment was completed.</p>'},
  vellumCompletionPost,
 ];
 selectedSource={highest_post_number:30,post_stream:{posts:vellumPosts}};
 const vellumUpdates = await api.buildProgressDigestTopics(vellumTopic,vellumPrevious,vellumCutoff);
 assert.deepEqual(vellumUpdates.map(item=>item.latestPostNumber),[30]);
 assert.deepEqual(vellumUpdates[0].updateCategory,{kind:'completion'});
 for (const locale of ['zh','en']) {
  const mail = api.digestMessage(locale,[],vellumUpdates,'https://offline.example/unsubscribe');
  const telegram = api.telegramDigestMessages(locale,[],vellumUpdates).join('\n');
  for (const content of [mail.html,mail.text,telegram]) assert.ok(content.includes(vellumSource));
 }
 assert.deepEqual(await api.buildProgressDigestTopics(vellumTopic,{...vellumPrevious,last_posted_at:vellumCompletionPost.created_at},vellumCutoff),[]);
 const invisibookReport = {
  post_number: 58,
  username: 'Lawliet_Chan',
  created_at: '2026-12-27T02:09:57.717Z',
  cooked: '<p>Weekly Report</p><p>2026.12.27</p><ul><li>update the invisibook paper for ACM CCS</li><li>test multi-node performance of invisibook for ACM CCS paper</li></ul>',
 };
 const invisibookSlug = 'dis-decentralized-privacy-order-book-appchain-based-on-ckb-l1-2026-phase-1';
 const invisibookUrl = `https://talk.nervos.org/t/${invisibookSlug}/10015/58`;
 const invisibookTopic = {
  id: 10015, slug: invisibookSlug, title: '[DIS] Invisibook',
  created_at: '2026-01-01T00:00:00Z', last_posted_at: invisibookReport.created_at, posts_count: 58,
 };
 const latestDigestCutoff = Date.parse('2026-12-26T08:22:26.014121Z');
 const previousInvisibook = { topic_id: 10015, posts_count: 57, last_posted_at: '2026-12-14T02:19:01.196Z' };
 const invisibookOpeningPost = { post_number: 1, username: 'Lawliet_Chan', cooked: '<p>Original proposal</p>' };
 selectedSource = { highest_post_number: 58, post_stream: { posts: [invisibookOpeningPost, invisibookReport] } };
 const invisibookUpdates = await api.buildProgressDigestTopics(invisibookTopic, previousInvisibook, latestDigestCutoff);
 assert.deepEqual(invisibookUpdates.map(update => update.latestPostNumber), [58]);
 assert.deepEqual(invisibookUpdates[0].updateCategory, { kind: 'weekly' });
 assert.equal(invisibookUpdates[0].latestPostCreatedAt, invisibookReport.created_at);
 const earlierInvisibookUpdate = { url: invisibookUrl.replace(/58$/, '56'), title: 'Earlier progress report' };
 const invisibookDetail = reviewedDetailCache(
  { id: '10015', status: 'executing', updates: [earlierInvisibookUpdate] },
  proposalOverridesById['10015'],
 );
 assert.equal(invisibookDetail.status, 'executing');
 assert.ok(invisibookDetail.updates.includes(earlierInvisibookUpdate));
 assert.ok(!invisibookDetail.updates.some(update => /\/57(?:[?#]|$)/.test(update.url)));
 const reviewedInvisibookUpdates = invisibookDetail.updates.filter(update => update.url === invisibookUrl);
 assert.equal(reviewedInvisibookUpdates.length, 1);
 const [reviewedInvisibook] = reviewedInvisibookUpdates;
 assert.equal(reviewedInvisibook.date, invisibookReport.created_at);
 assert.match(reviewedInvisibook.titleEn, /ACM CCS paper revisions and multi-node performance testing/);
 assert.match(reviewedInvisibook.titleZh, /ACM CCS 论文修订与多节点性能测试/);
 for (const locale of ['zh', 'en']) {
  const mail = api.digestMessage(locale, [], invisibookUpdates, 'https://offline.example/unsubscribe');
  const telegram = api.telegramDigestMessages(locale, [], invisibookUpdates).join('\n');
  for (const content of [mail.html, mail.text, telegram]) assert.ok(content.includes(invisibookUrl));
 }
 assert.deepEqual(await api.buildProgressDigestTopics(invisibookTopic, {
  ...previousInvisibook, last_posted_at: invisibookReport.created_at,
 }, latestDigestCutoff), []);
 selectedSource = { highest_post_number: 58, post_stream: { posts: [
  invisibookOpeningPost, { ...invisibookReport, username: 'other' },
 ] } };
 assert.deepEqual(await api.buildProgressDigestTopics(invisibookTopic, previousInvisibook, latestDigestCutoff), []);
 const fiberLatchPilot = {
  post_number: 9,
  username: 'Ticoworld',
  created_at: '2026-12-28T00:56:02.080Z',
  cooked: '<p>Hi everyone, a FiberLatch update.</p><p>FiberLatch has now been tested with a real Fiber mainnet payment.</p><p>In a controlled pilot, a 1 CKB payment allowed three uses and the fourth was denied. Retrying recovered the saved result without consuming another use.</p>',
 };
 const fiberLatchSlug = 'dis-fiberlatch-access-open-source-access-control-for-fiber-payments';
 const fiberLatchUrl = `https://talk.nervos.org/t/${fiberLatchSlug}/10414/9`;
 const fiberLatchTopic = {
  id: 10414, slug: fiberLatchSlug, title: '[DIS] FiberLatch Access',
  created_at: '2026-06-23T13:00:25.375Z', last_posted_at: fiberLatchPilot.created_at, posts_count: 9,
 };
 const fiberLatchPrevious = { topic_id: 10414, posts_count: 8, last_posted_at: '2026-10-10T00:00:00Z' };
 const fiberLatchCutoff = Date.parse('2026-12-27T08:22:26.136043Z');
 const fiberLatchFirstPost = { post_number: 1, username: fiberLatchPilot.username, cooked: '<p>Original proposal</p>' };
 selectedSource = { highest_post_number: 9, post_stream: { posts: [fiberLatchFirstPost, fiberLatchPilot] } };
 const fiberLatchDigest = await api.buildProgressDigestTopics(fiberLatchTopic, fiberLatchPrevious, fiberLatchCutoff);
 assert.deepEqual(fiberLatchDigest.map(update => update.latestPostNumber), [9]);
 assert.deepEqual(fiberLatchDigest[0].updateCategory, { kind: 'general' });
 assert.equal(fiberLatchDigest[0].latestPostCreatedAt, fiberLatchPilot.created_at);
 const fiberLatchReview = proposalOverridesById['10414'];
 const savedProposals = JSON.parse(await readFile(new URL('../data/proposals.generated.json', import.meta.url), 'utf8'));
 const savedFiberLatch = savedProposals.proposals.find(proposal => proposal.id === '10414');
 for (const { source, ...update } of savedFiberLatch.updates) {
  assert.deepEqual(fiberLatchReview.updates.find(candidate => candidate.url === update.url), update);
 }
 const cachedFiberLatch = reviewedDetailCache(savedFiberLatch, fiberLatchReview);
 assert.deepEqual(cachedFiberLatch.statusTags, ['vote-passed', 'completed']);
 assert.equal(cachedFiberLatch.executionComplete, true);
 const pilotEntries = cachedFiberLatch.updates.filter(update => update.url === fiberLatchUrl);
 assert.equal(pilotEntries.length, 1);
 assert.equal(pilotEntries[0].date, fiberLatchPilot.created_at);
 assert.match(pilotEntries[0].titleEn, /Controlled Fiber mainnet payment pilot/);
 assert.match(pilotEntries[0].titleZh, /受控的 Fiber 主网支付试点/);
 for (const locale of ['zh', 'en']) {
  const mail = api.digestMessage(locale, [], fiberLatchDigest, 'https://offline.example/unsubscribe');
  const telegram = api.telegramDigestMessages(locale, [], fiberLatchDigest).join('\n');
  for (const content of [mail.html, mail.text, telegram]) assert.ok(content.includes(fiberLatchUrl));
 }
 assert.deepEqual(await api.buildProgressDigestTopics(fiberLatchTopic, {
  ...fiberLatchPrevious, last_posted_at: fiberLatchPilot.created_at,
 }, fiberLatchCutoff), []);
 selectedSource = { highest_post_number: 9, post_stream: { posts: [
  fiberLatchFirstPost, { ...fiberLatchPilot, username: 'other' },
 ] } };
 assert.deepEqual(await api.buildProgressDigestTopics(fiberLatchTopic, fiberLatchPrevious, fiberLatchCutoff), []);
 const fiberNutsM2 = {
  post_number: 17,
  username: 'Code3ks',
  created_at: '2026-12-28T16:01:59.537Z',
  cooked: '<h2>M2 hosted LSP onboarding report</h2><p>Source release m2-hosted-lsp-onboarding, commit e70edec.</p><h3>Delivered work</h3><p>Hosted LSP onboarding was deployed to Pudge testnet. CI passed 642 tests. The December 28 checks moved no funds.</p>',
 };
 const fiberNutsSlug = 'dis-fibernuts-reliable-cashu-over-fiber-payments-with-hosted-lsp-onboarding';
 const fiberNutsUrl = `https://talk.nervos.org/t/${fiberNutsSlug}/11051/17`;
 const fiberNutsTopic = {
  id: 11051, slug: fiberNutsSlug, title: '[DIS] FiberNuts',
  created_at: '2026-10-26T14:46:54.890Z', last_posted_at: fiberNutsM2.created_at, posts_count: 17,
 };
 const fiberNutsPrevious = { topic_id: 11051, posts_count: 16, last_posted_at: '2026-12-28T08:22:26Z' };
 const fiberNutsCutoff = Date.parse(fiberNutsPrevious.last_posted_at);
 const fiberNutsFirst = { post_number: 1, username: 'Code3ks', cooked: '<p>Original proposal</p>' };
 selectedSource = { highest_post_number: 17, post_stream: { posts: [fiberNutsFirst, fiberNutsM2] } };
 const fiberNutsDigest = await api.buildProgressDigestTopics(fiberNutsTopic, fiberNutsPrevious, fiberNutsCutoff);
 assert.deepEqual(fiberNutsDigest.map(update => update.latestPostNumber), [17]);
 assert.deepEqual(fiberNutsDigest[0].updateCategory, { kind: 'milestone', milestone: '2', completion: false });
 assert.equal(fiberNutsDigest[0].latestPostCreatedAt, fiberNutsM2.created_at);
 assert.equal(fiberNutsDigest[0].budget, '$6,000 USD');
 const previousMilestone = selectForumProgressUpdates([fibernuts], 'Code3ks', '11051', fiberNutsSlug)[0];
 const fiberNutsDetail = reviewedDetailCache(
  { id: '11051', status: 'executing', updates: [previousMilestone] }, proposalOverridesById['11051'],
 );
 assert.equal(fiberNutsDetail.status, 'executing');
 assert.equal(fiberNutsDetail.budgetLabel, '$6,000 USD');
 assert.deepEqual(fiberNutsDetail.updates.map(update => update.url), [previousMilestone.url, fiberNutsUrl]);
 const reviewedM2 = fiberNutsDetail.updates[1];
 assert.equal(reviewedM2.date, fiberNutsM2.created_at);
 assert.match(reviewedM2.titleEn, /on CKB testnet/);
 assert.match(reviewedM2.titleZh, /CKB 测试网/);
 for (const locale of ['zh', 'en']) {
  const mail = api.digestMessage(locale, [], fiberNutsDigest, 'https://offline.example/unsubscribe');
  const telegram = api.telegramDigestMessages(locale, [], fiberNutsDigest).join('\n');
  for (const content of [mail.html, mail.text, telegram]) assert.ok(content.includes(fiberNutsUrl));
 }
 assert.deepEqual(await api.buildProgressDigestTopics(fiberNutsTopic, {
  ...fiberNutsPrevious, last_posted_at: fiberNutsM2.created_at,
 }, fiberNutsCutoff), []);
 selectedSource = { highest_post_number: 17, post_stream: { posts: [
  fiberNutsFirst, { ...fiberNutsM2, username: 'other' },
 ] } };
 assert.deepEqual(await api.buildProgressDigestTopics(fiberNutsTopic, fiberNutsPrevious, fiberNutsCutoff), []);
 assert.equal(sends,0);
}finally{globalThis.fetch=oldFetch;}
console.log('Validated shared observed-work eligibility, Twine #16/#17 exclusion, author-owned bilingual Cellula #23, RIVET delivery and historical digest replay (offline, zero sends/state writes).');
